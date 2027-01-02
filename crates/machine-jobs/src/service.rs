//! The `JobService` calls: each one checks its request and asks the [`Table`].

use std::{collections::HashMap, fs, os::unix::fs::PermissionsExt, path::PathBuf};

use machine_core::{Context, IdempotencyCache, refusal};
use machine_protocol::v1::{
    CancelJobRequest, CancelJobResponse, CreateJobFailure, CreateJobFailureReason,
    CreateJobRequest, CreateJobResponse, DeleteJobRequest, DeleteJobResponse, GetJobRequest,
    GetJobResponse, Job, ListJobsRequest, ListJobsResponse, OutputStream, ReadOutputRequest,
    ReadOutputResponse, WatchJobsRequest, WatchJobsResponse,
    job_service_server::{JobService, JobServiceServer},
};
use prost_types::Duration as ProtoDuration;
use tokio::{
    io::AsyncReadExt,
    sync::{broadcast, mpsc},
};
use tonic::{Code, Request, Response, Status};

use crate::{
    launch::Launch,
    now_ms,
    store::{StoredJob, Stream},
    table::Table,
};

const OUTPUT_CHUNK: usize = 512 * 1024;
/// The Machine sets these for each command, and a request cannot.
const MANAGED_ENV: [&str; 7] = ["PATH", "LANG", "HOME", "TMPDIR", "USER", "LOGNAME", "TERM"];

/// Where the state directory of the daemon holds its jobs.
pub const JOBS_DIRECTORY: &str = "jobs";

pub struct Jobs {
    context: Context,
    root: PathBuf,
    table: Table,
    cancels: IdempotencyCache<Result<Job, Status>>,
    deletes: IdempotencyCache<Result<(), Status>>,
}

type ReplyStream<T> = tokio_stream::wrappers::ReceiverStream<Result<T, Status>>;

/// Opens the job store and takes over the jobs of an earlier daemon.
#[allow(clippy::unused_async)]
pub async fn service(context: Context) -> anyhow::Result<JobServiceServer<Jobs>> {
    let root = context.state_dir.join(JOBS_DIRECTORY);
    fs::create_dir_all(&root)?;
    fs::set_permissions(&root, fs::Permissions::from_mode(0o700))?;
    Ok(JobServiceServer::new(Jobs {
        table: Table::open(&root)?,
        root,
        context,
        cancels: IdempotencyCache::default(),
        deletes: IdempotencyCache::default(),
    }))
}

#[tonic::async_trait]
impl JobService for Jobs {
    async fn create_job(
        &self,
        request: Request<CreateJobRequest>,
    ) -> Result<Response<CreateJobResponse>, Status> {
        let metadata = request
            .metadata()
            .get("x-stead-tool-call-id")
            .and_then(|value| value.to_str().ok());
        tracing::info!(tool_call_id = ?metadata, "Creating machine job");
        let result = match self.create(request.into_inner()).await {
            Ok(job) => machine_protocol::v1::create_job_response::Result::Job(job),
            Err(error) if error.code() == Code::Unavailable => {
                machine_protocol::v1::create_job_response::Result::Failure(CreateJobFailure {
                    reason: CreateJobFailureReason::Unavailable as i32,
                    message: error.message().to_owned(),
                })
            }
            Err(error) => return Err(error),
        };
        Ok(Response::new(CreateJobResponse {
            result: Some(result),
        }))
    }

    async fn get_job(
        &self,
        request: Request<GetJobRequest>,
    ) -> Result<Response<GetJobResponse>, Status> {
        let request = request.into_inner();
        let job = self.table.job(&request.job_id, &request.owner).await?;
        Ok(Response::new(GetJobResponse { job: Some(job) }))
    }

    async fn list_jobs(
        &self,
        _: Request<ListJobsRequest>,
    ) -> Result<Response<ListJobsResponse>, Status> {
        let (jobs, running) = self.table.jobs().await;
        Ok(Response::new(ListJobsResponse {
            jobs,
            running: u32::try_from(running).unwrap_or(u32::MAX),
        }))
    }

    type WatchJobsStream = ReplyStream<WatchJobsResponse>;
    async fn watch_jobs(
        &self,
        _: Request<WatchJobsRequest>,
    ) -> Result<Response<Self::WatchJobsStream>, Status> {
        let (sender, receiver) = mpsc::channel(32);
        let (snapshot, mut changes) = self.table.subscribe().await;
        tokio::spawn(async move {
            for job in snapshot {
                if sender
                    .send(Ok(WatchJobsResponse {
                        event: Some(machine_protocol::v1::watch_jobs_response::Event::Job(job)),
                    }))
                    .await
                    .is_err()
                {
                    return;
                }
            }
            if sender
                .send(Ok(WatchJobsResponse {
                    event: Some(
                        machine_protocol::v1::watch_jobs_response::Event::SnapshotEnd(
                            machine_protocol::v1::SnapshotEnd {},
                        ),
                    ),
                }))
                .await
                .is_err()
            {
                return;
            }
            loop {
                match changes.recv().await {
                    Ok(job) => {
                        if sender
                            .send(Ok(WatchJobsResponse {
                                event: Some(machine_protocol::v1::watch_jobs_response::Event::Job(
                                    job,
                                )),
                            }))
                            .await
                            .is_err()
                        {
                            return;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let _ = sender
                            .send(Err(Status::data_loss(
                                "Job updates were lost; reconnect for a fresh snapshot.",
                            )))
                            .await;
                        return;
                    }
                    Err(broadcast::error::RecvError::Closed) => return,
                }
            }
        });
        Ok(Response::new(tokio_stream::wrappers::ReceiverStream::new(
            receiver,
        )))
    }

    type ReadOutputStream = ReplyStream<ReadOutputResponse>;
    async fn read_output(
        &self,
        request: Request<ReadOutputRequest>,
    ) -> Result<Response<Self::ReadOutputStream>, Status> {
        let request = request.into_inner();
        let directory = self
            .table
            .directory(&request.job_id, &request.owner)
            .await?;
        let path = match OutputStream::try_from(request.stream) {
            Ok(OutputStream::Stdout) => directory.output_path(Stream::Stdout),
            Ok(OutputStream::Stderr) => directory.output_path(Stream::Stderr),
            _ => return Err(refusal::invalid_argument("Unknown job output stream.")),
        };
        let (sender, receiver) = mpsc::channel(4);
        tokio::spawn(async move {
            let mut file = match tokio::fs::File::open(path).await {
                Ok(file) => file,
                Err(error) => {
                    let _ = sender.send(Err(Status::not_found(error.to_string()))).await;
                    return;
                }
            };
            if let Err(error) =
                tokio::io::AsyncSeekExt::seek(&mut file, std::io::SeekFrom::Start(request.offset))
                    .await
            {
                let _ = sender.send(Err(Status::internal(error.to_string()))).await;
                return;
            }
            let mut offset = request.offset;
            let mut remaining = request.limit;
            let mut buffer = vec![0; OUTPUT_CHUNK];
            loop {
                let size = if request.limit == 0 {
                    buffer.len()
                } else {
                    buffer
                        .len()
                        .min(usize::try_from(remaining).unwrap_or(usize::MAX))
                };
                if size == 0 {
                    break;
                }
                let count = match file.read(&mut buffer[..size]).await {
                    Ok(count) => count,
                    Err(error) => {
                        let _ = sender.send(Err(Status::internal(error.to_string()))).await;
                        return;
                    }
                };
                if count == 0 {
                    break;
                }
                if sender
                    .send(Ok(ReadOutputResponse {
                        offset,
                        data: buffer[..count].to_vec(),
                    }))
                    .await
                    .is_err()
                {
                    return;
                }
                offset = offset.saturating_add(count as u64);
                remaining = remaining.saturating_sub(count as u64);
            }
        });
        Ok(Response::new(tokio_stream::wrappers::ReceiverStream::new(
            receiver,
        )))
    }

    async fn cancel_job(
        &self,
        request: Request<CancelJobRequest>,
    ) -> Result<Response<CancelJobResponse>, Status> {
        let request = request.into_inner();
        let table = self.table.clone();
        let request_id = owner_scoped_request_id(&request.owner, &request.request_id);
        let job = self
            .cancels
            .run(&request_id, || async move {
                // A task of its own, so a caller that goes away does not end the stop.
                tokio::spawn(async move { table.stop(&request.job_id, &request.owner).await })
                    .await
                    .map_err(|error| {
                        Status::internal(format!("Job cancellation task failed: {error}"))
                    })?
            })
            .await
            .map_err(|_| Status::internal("idempotent work panicked"))??;
        Ok(Response::new(CancelJobResponse { job: Some(job) }))
    }

    async fn delete_job(
        &self,
        request: Request<DeleteJobRequest>,
    ) -> Result<Response<DeleteJobResponse>, Status> {
        let request = request.into_inner();
        let table = self.table.clone();
        let request_id = owner_scoped_request_id(&request.owner, &request.request_id);
        self.deletes
            .run(&request_id, || async move {
                table.delete(&request.job_id, &request.owner).await
            })
            .await
            .map_err(|_| Status::internal("idempotent work panicked"))??;
        Ok(Response::new(DeleteJobResponse {}))
    }
}

impl Jobs {
    async fn create(&self, request: CreateJobRequest) -> Result<Job, Status> {
        if request.job_id.len() != 32
            || !request
                .job_id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(refusal::invalid_argument(
                "Job id must be 32 lowercase hexadecimal characters.",
            ));
        }
        if let Some(known) = self.table.known_start(&request.job_id).await {
            return known;
        }
        let cwd = self.working_directory(request.cwd.as_deref())?;
        let lifetime_ms = request
            .timeout
            .as_ref()
            .map(duration_ms)
            .transpose()?
            .unwrap_or(0);
        let limits = self.context.limits();
        let job = Launch {
            env: command_environment(request.env)?,
            output_ceiling: limits.job_output_bytes,
            start: StoredJob {
                job_id: request.job_id,
                owner: request.owner,
                command: request.command,
                cwd,
                started_at_ms: now_ms(),
                boot_id: machine_core::facts::boot_id(),
                lifetime_ms,
            },
        };
        self.table
            .start(&self.root, limits.max_running_jobs, job)
            .await
    }

    fn working_directory(&self, requested: Option<&str>) -> Result<String, Status> {
        let guard = self.context.guard();
        let guarded = if let Some(path) = requested {
            guard.resolve(path)?
        } else {
            let root = guard.roots().first().ok_or_else(|| {
                refusal::invalid_argument(
                    "No registered root is available as the job working directory.",
                )
            })?;
            guard.resolve(&root.to_string_lossy())?
        };
        guard.verify_unchanged(&guarded)?;
        Ok(guarded.canonical.to_string_lossy().into_owned())
    }
}

/// The whole environment of a command: the managed variables and the requested ones.
fn command_environment(
    mut env: HashMap<String, String>,
) -> Result<HashMap<String, String>, Status> {
    if let Some(name) = env.keys().find(|name| MANAGED_ENV.contains(&name.as_str())) {
        return Err(refusal::invalid_argument(format!(
            "Environment variable {name} is managed by the Machine."
        )));
    }
    let path = std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into());
    env.insert("PATH".into(), path);
    env.insert("LANG".into(), "C.UTF-8".into());
    env.insert("TERM".into(), "dumb".into());
    for name in ["HOME", "TMPDIR", "USER", "LOGNAME"] {
        if let Ok(value) = std::env::var(name) {
            env.insert(name.into(), value);
        }
    }
    Ok(env)
}

fn owner_scoped_request_id(owner: &str, request_id: &str) -> String {
    if request_id.is_empty() {
        String::new()
    } else {
        format!("{}:{owner}{request_id}", owner.len())
    }
}

fn duration_ms(duration: &ProtoDuration) -> Result<u64, Status> {
    if duration.seconds < 0 || duration.nanos < 0 || duration.nanos >= 1_000_000_000 {
        return Err(refusal::invalid_argument(
            "Job timeout must be a non-negative duration.",
        ));
    }
    let nanos = u64::try_from(duration.nanos).unwrap_or(u64::MAX);
    let nanos_ms = nanos.saturating_add(999_999) / 1_000_000;
    let millis = u64::try_from(duration.seconds)
        .unwrap_or(u64::MAX)
        .saturating_mul(1000)
        .saturating_add(nanos_ms);
    Ok(millis)
}
