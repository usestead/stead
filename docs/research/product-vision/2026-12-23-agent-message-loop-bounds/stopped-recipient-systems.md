---
type: Research
title: "Messages for a deliberately stopped recipient outside agent harnesses"
description: "Compares whether actor runtimes, workflow engines, queues, mail, push, and CI refuse, hold, drop, or start on a message for a recipient that was stopped on purpose."
tags: [agent-communication, cancellation, message-queues, prior-art, write-chat]
status: draft
observed: { date: "2026-12-24" }
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24" }
sources:
  - id: otp-sup
    resource: "https://github.com/erlang/otp/blob/297479a5012a973030594a3118fa7289b26c5e33/lib/stdlib/src/supervisor.erl#L214-L738"
    title: "Erlang/OTP: restart types and terminate_child"
  - id: otp-code
    resource: "https://github.com/erlang/otp/blob/297479a5012a973030594a3118fa7289b26c5e33/lib/stdlib/src/supervisor.erl#L1007-L1841"
    title: "Erlang/OTP: restart and sibling restart code"
  - id: otp-send
    resource: "https://github.com/erlang/otp/blob/297479a5012a973030594a3118fa7289b26c5e33/erts/preloaded/src/erlang.erl#L8896-L8920"
    title: "Erlang/OTP: send/2"
  - id: otp-call
    resource: "https://github.com/erlang/otp/blob/297479a5012a973030594a3118fa7289b26c5e33/lib/stdlib/src/gen_server.erl#L1262-L1270"
    title: "Erlang/OTP: gen_server call errors"
  - id: pk-dead
    resource: "https://github.com/apache/pekko/blob/585dc77b17c02d9b7f8f39505b48403a5e470ea5/docs/src/main/paradox/general/message-delivery-reliability.md#L323-L360"
    title: "Apache Pekko: dead letters"
  - id: pk-shard
    resource: "https://github.com/apache/pekko/blob/585dc77b17c02d9b7f8f39505b48403a5e470ea5/docs/src/main/paradox/typed/cluster-sharding.md#L313-L327"
    title: "Apache Pekko: passivation"
  - id: orl-over
    resource: "https://github.com/dotnet/docs/blob/25862682b8bbf636580ab70f6b28eb39bac8b08a/docs/orleans/overview.md#L110-L113"
    title: "Orleans docs: virtual actors"
  - id: orl-act
    resource: "https://github.com/dotnet/docs/blob/25862682b8bbf636580ab70f6b28eb39bac8b08a/docs/orleans/benefits.md#L27-L31"
    title: "Orleans docs: transparent activation"
  - id: tmp-send
    resource: "https://github.com/temporalio/documentation/blob/1fbe8730129c7f8f7b46c93de39cb1f85cbcd442/docs/encyclopedia/workflow-message-passing/sending-messages.mdx#L57-L87"
    title: "Temporal docs: Signal-With-Start and closed executions"
  - id: tmp-pause
    resource: "https://github.com/temporalio/documentation/blob/1fbe8730129c7f8f7b46c93de39cb1f85cbcd442/docs/encyclopedia/workflow/workflow-pause.mdx#L22-L165"
    title: "Temporal docs: Workflow Pause"
  - id: tmp-sched
    resource: "https://github.com/temporalio/documentation/blob/1fbe8730129c7f8f7b46c93de39cb1f85cbcd442/docs/encyclopedia/workflow/schedule.mdx#L185-L264"
    title: "Temporal docs: Schedule pause, catchup window and pause-on-failure"
  - id: tmp-status
    resource: "https://github.com/temporalio/temporal/blob/27a8c6b8ba594e23f2664f08d59dc4c5255c8c5b/service/history/consts/const.go#L129-L136"
    title: "Temporal: failed workflow statuses"
  - id: az-http
    resource: "https://learn.microsoft.com/en-us/azure/durable-task/durable-functions/durable-functions-http-api"
    title: "Durable Functions docs: HTTP API"
  - id: az-event
    resource: "https://learn.microsoft.com/en-us/azure/durable-task/common/durable-task-external-events"
    title: "Durable Task docs: external events"
  - id: az-code
    resource: "https://github.com/Azure/durabletask/blob/f806dbee2805852e1a9aa43c480bc5393820c766/src/DurableTask.Core/TaskOrchestrationContext.cs#L613-L657"
    title: "Durable Task: events while suspended"
  - id: pgb-jobs
    resource: "https://github.com/timgit/pg-boss/blob/99a78fd6c060ef7c44501e312a380bee98b6f06a/docs/api/jobs.md#L52-L584"
    title: "pg-boss 12.25.0: retention, cancel and resume"
  - id: bmq-doc
    resource: "https://github.com/taskforcesh/bullmq/blob/7c58ef60b07ff5ce4eaf6d05dc90a3997479820d/docs/gitbook/guide/workers/pausing-queues.md#L1-L5"
    title: "BullMQ: pausing queues"
  - id: bmq-add
    resource: "https://github.com/taskforcesh/bullmq/blob/7c58ef60b07ff5ce4eaf6d05dc90a3997479820d/src/commands/addStandardJob-9.lua#L109-L118"
    title: "BullMQ: adding a job to a paused queue"
  - id: cel-rev
    resource: "https://github.com/celery/celery/blob/6fcdbf904d410749ad7676d8ff6b1b25d6e19675/docs/userguide/workers.rst#L564-L700"
    title: "Celery 5.7.0: revoking tasks"
  - id: k8s-cron
    resource: "https://github.com/kubernetes/website/blob/7420e6bb42351bac86b577b41cf0aa54e28a4e1a/content/en/docs/concepts/workloads/controllers/cron-jobs.md#L107-L246"
    title: "Kubernetes docs: CronJob deadline and suspension"
  - id: k8s-job
    resource: "https://github.com/kubernetes/website/blob/7420e6bb42351bac86b577b41cf0aa54e28a4e1a/content/en/docs/concepts/workloads/controllers/job.md#L1131-L1158"
    title: "Kubernetes docs: suspending a Job"
  - id: sd-service
    resource: "https://github.com/systemd/systemd/blob/43cffb16c8aa4da3a4511c8636e3ec925fab15c3/man/systemd.service.xml#L1037-L1043"
    title: "systemd 263: exceptions to Restart="
  - id: sd-ctl
    resource: "https://github.com/systemd/systemd/blob/43cffb16c8aa4da3a4511c8636e3ec925fab15c3/man/systemctl.xml#L444-L1262"
    title: "systemd 263: systemctl stop and mask"
  - id: rfc3834
    resource: "https://www.rfc-editor.org/rfc/rfc3834#section-2"
    title: "RFC 3834 section 2: when to send automatic responses"
  - id: rfc3463
    resource: "https://www.rfc-editor.org/rfc/rfc3463#section-3.3"
    title: "RFC 3463 section 3.3: mailbox status"
  - id: rfc5321
    resource: "https://www.rfc-editor.org/rfc/rfc5321#section-6.2"
    title: "RFC 5321 section 6.2: unwanted, unsolicited and attack messages"
  - id: goog
    resource: "https://knowledge.workspace.google.com/admin/users/suspend-a-user-temporarily"
    title: "Google Workspace help: suspend a user"
  - id: pfx
    resource: "https://github.com/vdukhovni/postfix/blob/fcd289d8fe8fc0a2d22012193f49c2b1b9d56723/postfix/man/man1/postsuper.1#L128-L166"
    title: "Postfix: mail on hold"
  - id: slack-dnd
    resource: "https://slack.com/help/articles/214908388-Pause-your-Slack-notifications"
    title: "Slack help: pause notifications"
  - id: slack-ev
    resource: "https://docs.slack.dev/apis/events-api/"
    title: "Slack docs: Events API error handling"
  - id: apns
    resource: "https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns"
    title: "Apple docs: sending requests to APNs"
  - id: fcm
    resource: "https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan"
    title: "Firebase docs: message lifespan"
  - id: gha-dis
    resource: "https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows.md#L20-L33"
    title: "GitHub docs: disabling a workflow"
  - id: gha-conc
    resource: "https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/actions/actions-group-concurrency.md#L1-L32"
    title: "GitHub docs: concurrency groups"
  - id: jen-job
    resource: "https://github.com/jenkinsci/jenkins/blob/d45767a96c55103e240701ad9a662647ff6158ee/core/src/main/java/jenkins/model/ParameterizedJobMixIn.java#L162-L213"
    title: "Jenkins 2.596: builds of a disabled job"
  - id: jen-q
    resource: "https://github.com/jenkinsci/jenkins/blob/d45767a96c55103e240701ad9a662647ff6158ee/core/src/main/java/hudson/model/Queue.java#L2929-L2933"
    title: "Jenkins 2.596: queue items during quiet-down"
  - id: r-dietpi
    resource: "https://dietpi.com/forum/t/docker-service-wont-stop/19169"
    title: "DietPi forum: Docker service restarts after a stop"
  - id: r-button
    resource: "https://buttondown.com/blog/incident-0035"
    title: "Buttondown: incident 35"
  - id: r-qiita
    resource: "https://qiita.com/sekinet/items/c717104fbb9bd74872f0"
    title: "Qiita: a suspended CronJob on Kubernetes 1.22"
  - id: r-aws
    resource: "https://aws.amazon.com/builders-library/avoiding-insurmountable-queue-backlogs/"
    title: "Amazon Builders Library: queue backlogs"
---

# Messages for a deliberately stopped recipient outside agent harnesses

## Summary

This study grades 32 mechanisms in actor runtimes, workflow engines, queues, mail, push, and CI. 7 refuse the message, 10 hold it, 3 hold only the latest one, 5 start the recipient, 6 drop the message, and 1 blocks it with no sender result found. 18 of the 32 apply to a recipient that a person paused, suspended, disabled, or stopped: 3 refuse, 8 hold, 1 holds the latest, 4 drop, 1 blocks, and 1 starts. The single start in that group is a systemd service whose socket stayed active, and `systemctl stop` warns the administrator about it.[^sd-ctl] Erlang supervisors and systemd both exempt an intentional stop from automatic restart, but in each system another path can still start the recipient.[^otp-sup][^sd-service] Documented default age limits on waiting items run from two hours to one year, and Postfix instead suspends expiry while a message is on hold.[^slack-ev][^tmp-sched][^pfx]

## Rules by system

Each row is one mechanism, so a product with two behaviors has two rows. **Refuse** means that the sender receives an error. **Drop** means that the message is lost or skipped without an error. **Hold latest** means that at most one waiting item survives. **Blocked** means that delivery fails and the sender's result was not found. The condition starts with the kind of stop: a person's act, any end state, an idle recipient, or an offline one. Numbers in parentheses are GitHub stars read on the inspection date. Erlang, Pekko, BullMQ, and Durable Task pins are branch commits, not releases.

| System                                               | Family    | Rule        | Exact condition                                                                                 | What reopens it                                                       | What the sender observes                                                                                   | Source                |
| ---------------------------------------------------- | --------- | ----------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------- |
| Erlang `send/2` (12,346 stars)                       | Actor     | Drop        | Any end: the process has exited, for any reason                                                 | Nothing. A replacement process has a new identifier                   | Nothing. The call returns the message as usual                                                             | [^otp-send]           |
| Erlang `gen_server:call`                             | Actor     | Refuse      | Any end: the called process has terminated                                                      | A caller that finds the replacement process                           | The call exits with `noproc`                                                                               | [^otp-call]           |
| Apache Pekko, stopped actor (1,688)                  | Actor     | Drop        | Any end: the actor does not exist when the message arrives                                      | Application code creates a new actor                                  | Nothing. A copy goes to `/deadLetters` when the runtime can detect the loss                                | [^pk-dead]            |
| Apache Pekko Cluster Sharding                        | Actor     | Start       | Idle: a message arrives between the `Passivate` request of an unused entity and its termination | The next message, in a new incarnation                                | No notice of the restart found                                                                             | [^pk-shard]           |
| Microsoft Orleans (10,946)                           | Actor     | Start       | Idle: the runtime deactivated the grain                                                         | The next message                                                      | No notice of the activation found                                                                          | [^orl-over][^orl-act] |
| Temporal Signal, closed execution (25,256)           | Workflow  | Refuse      | Any end: completed, failed, cancelled, terminated, or timed out                                 | A new execution under the same Workflow Id                            | `NOT_FOUND`: "workflow execution already completed"                                                        | [^tmp-send]           |
| Temporal Signal-With-Start                           | Workflow  | Start       | Any end: no execution with that Workflow Id is running                                          | The message itself, because its sender chose this operation           | No difference between the two branches found                                                               | [^tmp-send]           |
| Temporal Signal, paused execution                    | Workflow  | Hold        | Person: an operator paused the execution                                                        | Unpause by an operator                                                | The Signal is accepted and recorded                                                                        | [^tmp-pause]          |
| Temporal Update or Query, paused execution           | Workflow  | Refuse      | Person: an operator paused the execution                                                        | Unpause by an operator                                                | A rejection                                                                                                | [^tmp-pause]          |
| Temporal paused Schedule                             | Workflow  | Drop        | Person: an operator paused the Schedule, so its spec has no effect                              | Unpause. A manual trigger works while it is paused                    | No sender exists. The clock is the trigger                                                                 | [^tmp-sched]          |
| Azure Durable Functions event, ended instance        | Workflow  | Refuse      | Any end: the instance completed or failed. The page does not name terminated instances          | Not found for this call                                               | HTTP 410 from the HTTP API                                                                                 | [^az-http]            |
| Azure Durable Task event, suspended instance (1,749) | Workflow  | Hold        | Person: the instance was suspended through the client API                                       | Resume, or terminate                                                  | HTTP 202 means accepted for processing. No suspension notice found                                         | [^az-code][^az-http]  |
| pg-boss 12.25.0, queue with no worker (4,239)        | Queue     | Hold        | No worker: a job stays in the created state because no worker polls the queue                   | A new worker                                                          | No notice was found when an unstarted job expires                                                          | [^pgb-jobs]           |
| BullMQ paused queue (9,700)                          | Queue     | Hold        | Person: the queue was paused globally                                                           | `resume`                                                              | A job id, as for a queue that is not paused                                                                | [^bmq-doc][^bmq-add]  |
| Celery revoked task id (29,434)                      | Queue     | Drop        | Person: the worker holds the id in its revoked list                                             | Expiry of the revoke, or a restart of all workers without `--statedb` | The result backend shows `REVOKED`                                                                         | [^cel-rev]            |
| Kubernetes suspended Job (127,813)                   | Scheduler | Hold        | Person: `.spec.suspend` is true                                                                 | Setting the field to false                                            | A `Suspended` condition and an event on the Job                                                            | [^k8s-job]            |
| Kubernetes suspended CronJob                         | Scheduler | Hold latest | Person: `.spec.suspend` is true and no starting deadline is set                                 | Setting the field to false starts one Job at once                     | No sender exists. The clock is the trigger                                                                 | [^k8s-cron]           |
| systemd service stopped, socket active (17,170)      | Scheduler | Start       | Person: an administrator stopped the service and left its socket unit active                    | The next connection                                                   | The client: no notice found. The administrator: a warning at stop time                                     | [^sd-ctl][^r-dietpi]  |
| systemd masked unit                                  | Scheduler | Refuse      | Person: an administrator masked the unit                                                        | `systemctl unmask`                                                    | Not read for a socket client                                                                               | [^sd-ctl]             |
| Vacation responder, RFC 3834                         | Mail      | Hold        | Person: the recipient is away and turned the responder on                                       | The recipient reads the mailbox                                       | One notice, then none for 7 days by default                                                                | [^rfc3834]            |
| Disabled mailbox, RFC 3463                           | Mail      | Refuse      | Not stated: the mailbox exists and does not accept messages                                     | Re-enabling, if the condition is temporary                            | Status `X.2.1`, transient or permanent                                                                     | [^rfc3463]            |
| Google Workspace suspended user                      | Mail      | Blocked     | Person: an administrator suspended the account                                                  | An administrator restores the account                                 | New mail is "blocked". The text that the sender receives was not found                                     | [^goog]               |
| Postfix hold queue (mirror, 591)                     | Mail      | Hold        | Person: an administrator put the message on hold                                                | `postsuper -H`                                                        | No notice found                                                                                            | [^pfx]                |
| Slack paused notifications                           | Messaging | Hold        | Person: the recipient paused notifications                                                      | A timer, a schedule, or the recipient                                 | A snooze icon, and one urgent override per day for a direct message                                        | [^slack-dnd]          |
| Apple Push Notification service                      | Push      | Hold latest | Offline: the device is unreachable                                                              | The device comes online                                               | Not read                                                                                                   | [^apns]               |
| Firebase Cloud Messaging                             | Push      | Hold        | Offline: the device is not connected                                                            | The device connects                                                   | The send is accepted, even if Firebase discards the message because the device was absent for over a month | [^fcm]                |
| GitHub Actions disabled workflow (docs, 21,799)      | CI        | Drop        | Person: a person disabled the workflow                                                          | A person enables it                                                   | No notice found                                                                                            | [^gha-dis]            |
| GitHub Actions `cancel-in-progress`                  | CI        | Start       | New event: a newer run joined the concurrency group and cancelled this one                      | The newer run replaces it                                             | The older run ends as cancelled                                                                            | [^gha-conc]           |
| GitHub Actions pending run                           | CI        | Hold latest | Busy: another run holds the concurrency group                                                   | The group becomes free                                                | An older pending run is cancelled                                                                          | [^gha-conc]           |
| Jenkins disabled job, HTTP build (26,862)            | CI        | Refuse      | Person: the job is disabled                                                                     | A person enables it                                                   | HTTP 409: "is not buildable"                                                                               | [^jen-job]            |
| Jenkins disabled job, trigger from code              | CI        | Drop        | Person: the job is disabled                                                                     | A person enables it                                                   | The method returns `null`                                                                                  | [^jen-job]            |
| Jenkins preparing for shutdown                       | CI        | Hold        | Person: an administrator put the controller in quiet-down                                       | The controller leaves quiet-down                                      | The queue item shows the cause of the blockage                                                             | [^jen-q]              |

The sources support the split between the two actor models. Orleans says that actors "always exist, virtually" and that nobody can explicitly create or destroy one.[^orl-over] A message therefore activates the grain, which is the start rule.[^orl-act] Erlang and Pekko let the application end an actor, and a later message is refused or dropped.[^otp-send][^otp-call][^pk-dead] The Orleans pages read describe no state in which a person stops a grain, so Orleans gives no evidence about a deliberate stop.

pg-boss 12.25.0 has no queue pause in the files read: its queue, job, worker, scheduling, and operations pages, `plans.ts`, `manager.ts`, and `timekeeper.ts`. It offers `cancel` and `resume` for single jobs, and `resume` returns only a cancelled job to the created state.[^pgb-jobs]

## An intentional stop against a crash

**Erlang supervisors separate the two by exit reason.** A `permanent` child always restarts, and a `temporary` child never does. "A `transient` child process is restarted only if it terminates abnormally, that is, with another exit reason than `normal`, `shutdown`, or `{shutdown,Term}`."[^otp-sup]

**An operator's stop is a separate operation.** `terminate_child/2` ends the child and keeps its specification, unless the child is temporary. The documentation then names two ways back: "The child process can later be restarted by the supervisor", or a caller uses `restart_child/2`.[^otp-sup] The source shows one case of the first way. `del_child` keeps the specification of a terminated child, and `start_children` starts every specification that it receives. Under `one_for_all`, the restart of a crashed sibling therefore also starts a child that an operator had terminated. Under `rest_for_one`, the same happens to children that started after the crashed one.[^otp-code] This is a reading of the code, not a run.

**systemd exempts the administrator's stop from `Restart=`.** The manual says the service will not be restarted if "the service is stopped with `systemctl stop` or an equivalent operation".[^sd-service] That exemption covers only the restart policy. An active socket, or another trigger, can still start the service. systemd handles this with text: "If a unit that gets stopped can still be triggered by other units, a warning containing the names of the triggering units is shown."[^sd-ctl] `mask` is the stronger stop. It "prohibits all kinds of activation of the unit, including enablement and manual activation".[^sd-ctl]

**Temporal mostly does not separate them.** A Signal to any closed execution gets the same error.[^tmp-send] The reuse policy "Allow Duplicate Failed Only" counts cancelled and terminated executions together with failed and timed-out ones.[^tmp-status] Its Schedules do draw the line. Pause-on-failure reacts to a failure or timeout, "but not Cancellation or Termination".[^tmp-sched]

| System                        | After a crash               | After an intentional stop            | Who can restart after the stop                             |
| ----------------------------- | --------------------------- | ------------------------------------ | ---------------------------------------------------------- |
| Erlang, `transient` child     | The supervisor restarts it  | Stays down                           | `restart_child/2`, or a sibling crash under two strategies |
| Erlang, `permanent` child     | The supervisor restarts it  | Stays down after `terminate_child/2` | The same two paths                                         |
| systemd, `Restart=on-failure` | The manager restarts it     | Stays down                           | An administrator, or any active trigger unit               |
| systemd, masked unit          | Not applicable              | Stays down                           | An administrator, after `unmask`                           |
| Temporal execution            | Closed. A Signal is refused | Closed. A Signal is refused          | Any client that starts the same Workflow Id                |
| Temporal paused execution     | Not applicable              | Paused                               | An operator, by unpausing                                  |

## What a hold costs

**A burst on release.** Unsuspending a CronJob that has no starting deadline starts a Job for the most recent missed schedule immediately.[^k8s-cron] Firebase delivers "all pending messages" when a device connects, unless a collapse key replaced the older ones.[^fcm] Buttondown reported a second backlog that peaked at 60,000 after it resumed a paused large send with fewer workers. The company wrote that it did not notice this at the time.[^r-button]

**A recipient that does not come back.** One user suspended a one-minute CronJob for eight hours on Kubernetes 1.22. The user reported that it created no Jobs after the release, because it had passed 100 missed schedules.[^r-qiita] The current page describes a different result: a warning event, and one Job for the latest schedule.[^k8s-cron]

**Stale work.** Amazon writes that, with a backlog, "Work can be completed too late for the results to be useful".[^r-aws] The Kubernetes page gives a backup Job as its example. A backup that starts more than eight hours late "wouldn't be useful".[^k8s-cron]

**Time that keeps passing.** A paused Temporal execution still reaches its timeouts, and its timers still fire. Workflow code processes them after the unpause.[^tmp-pause]

**A stop that expires.** Celery holds at most 50,000 revoked ids by default. Above that limit, a revoke lasts three hours. If every worker restarts without `--statedb`, the list is lost and a revoked task can run.[^cel-rev]

| System                     | Limit on held items                | Default                       | What happens at the limit                |
| -------------------------- | ---------------------------------- | ----------------------------- | ---------------------------------------- |
| pg-boss 12.25.0            | Age of a job that has not started  | 14 days                       | The row is deleted[^pgb-jobs]            |
| Temporal Schedule          | Catchup window                     | One year                      | The late action is not taken[^tmp-sched] |
| Kubernetes CronJob         | `startingDeadlineSeconds`          | None                          | The occurrence is skipped[^k8s-cron]     |
| Slack Events API           | Age of an undelivered event        | Two hours                     | No further delivery attempt[^slack-ev]   |
| Firebase                   | Time to live                       | Four weeks                    | The message is discarded[^fcm]           |
| Apple push                 | One stored notification per bundle | 30 days or less               | A newer one usually replaces it[^apns]   |
| GitHub Actions concurrency | Pending runs per group             | One, or 100 with `queue: max` | A run is cancelled[^gha-conc]            |
| Postfix hold queue         | None while on hold                 | No expiry                     | Expiry applies again after release[^pfx] |

A paused Temporal Schedule skips its actions, and an operator uses a backfill to run them on purpose.[^tmp-sched]

## What the sender is told

**Refusals name a state, not a person.** Temporal says that the execution is already completed, even if someone cancelled it.[^tmp-send] Jenkins says that the job "is not buildable".[^jen-job] Durable Functions returns 410 for an instance that completed or failed.[^az-http] RFC 3463 has a code for a disabled mailbox and separates a temporary condition from a permanent one.[^rfc3463] No refusal text read here says who stopped the recipient.

**Holds usually return a normal receipt.** BullMQ stores the job and returns its id whether or not the queue is paused.[^bmq-add] Temporal records the Signal, and the pause page describes no pause marker in the reply to the sender.[^tmp-pause] Slack and the vacation responder do tell the sender. Slack shows the paused state before the message is sent, and lets the sender override it once per day.[^slack-dnd] RFC 3834 limits the notice instead. A responder should not repeat it to the same sender within several days, and it should not answer automatic mail.[^rfc3834]

**Drops usually return nothing, or a success.** Celery is an exception, because its result backend shows `REVOKED`.[^cel-rev] Erlang's `send/2` fails only for an unregistered name.[^otp-send] Pekko gives the loss to a debugging channel on a best-effort basis, not to the sender.[^pk-dead] One product can differ by entry point. Jenkins answers 409 over HTTP and returns `null` to internal callers.[^jen-job] Durable Task answers 404 over HTTP for an unknown instance, while its events page says that the message "is discarded".[^az-http][^az-event]

**Reported consequences of a silent drop.** RFC 5321 calls dropping mail without notice "extremely dangerous". It adds that misuse "could easily undermine confidence in the reliability of the Internet's mail systems".[^rfc5321] Pekko describes the usual symptom as a send that "does not arrive consistently", which developers then trace through dead letters.[^pk-dead]

## Mapping to the three candidate rules

**Refuse.** Temporal, Durable Functions, `gen_server:call`, Jenkins over HTTP, disabled mailboxes, and masked systemd units use it. Most of these rows cover any end state, so the error does not separate a person's stop from a normal finish. Temporal documents the work this moves to the sender: handle the error at the send, because the execution can close between a status check and the Signal.[^tmp-send] Where a second entry point returns no error, as in Jenkins, the refusal becomes a silent drop.[^jen-job]

**Hold.** Paused Temporal and Durable Task executions, BullMQ, suspended Jobs, Postfix, Slack, and vacation mail use it. The first five wait for an explicit release. A timer can end a Slack pause. The reported failures are a burst after release, stale work, and a stop that itself expires.[^r-button][^r-aws][^cel-rev] CronJobs and Apple push limit the burst by keeping one item, and lose the others.[^k8s-cron][^apns]

**Start.** Orleans and Pekko sharding use it for idle recipients that no person stopped. Temporal uses it only when the sender picks Signal-With-Start, which starts a new execution whenever none is running.[^tmp-send] systemd uses it after a deliberate stop, when a trigger unit stays active. The reported failure is a stop that does not last. A DietPi user stopped Docker for a backup and found that `docker.socket` had started it again. The user traced the connections to two monitoring containers.[^r-dietpi]

## Unverified

- **Unversioned pages.** Microsoft Learn, Slack, Apple, Firebase, Google, and Amazon pages have no version pin. They are vendor claims.
- **Reporters' claims.** The Buttondown, DietPi, and Qiita accounts were not reproduced. No system in this study was run.
- **Documentation repositories.** `github/docs`, `kubernetes/website`, `dotnet/docs`, and `temporalio/documentation` are not product source. `vdukhovni/postfix` is a mirror.
- **Temporal Workflow Pause.** The page marks it as pre-release, and self-hosted servers must enable it.[^tmp-pause]
- **Temporal held Signals.** No limit specific to Signals held during a pause was found in the pause and limits pages.
- **Durable Functions.** The HTTP page does not say what happens to an event for a terminated instance. The hold for a suspended instance comes from the core framework source, not from the Functions extension.
- **A GitHub run that a person cancelled.** The cancellation pages describe no effect on later events, and no page read states the rule directly.
- **A disabled GitHub workflow.** What the author of a triggering event sees was not found.
- **Push do-not-disturb.** The Apple and Firebase pages cover offline devices. Neither source states what a person's do-not-disturb setting does to delivery.
- **Google Workspace.** The error that an outside sender receives was not found on the page read.
- **Slack Events API.** Events that occur while a subscription is disabled were not described as held or lost.
- **Not graded.** Sidekiq has only an unversioned wiki page for its paid pause feature. Discord's status page refused the request. Cadence and the Discord Gateway were read but left out of the counts. AWS Step Functions, GitLab CI, and SMS were not read.

[^otp-sup]: [Erlang/OTP: restart types and terminate_child](https://github.com/erlang/otp/blob/297479a5012a973030594a3118fa7289b26c5e33/lib/stdlib/src/supervisor.erl#L214-L738)

[^otp-code]: [Erlang/OTP: restart and sibling restart code](https://github.com/erlang/otp/blob/297479a5012a973030594a3118fa7289b26c5e33/lib/stdlib/src/supervisor.erl#L1007-L1841)

[^otp-send]: [Erlang/OTP: send/2](https://github.com/erlang/otp/blob/297479a5012a973030594a3118fa7289b26c5e33/erts/preloaded/src/erlang.erl#L8896-L8920)

[^otp-call]: [Erlang/OTP: gen_server call errors](https://github.com/erlang/otp/blob/297479a5012a973030594a3118fa7289b26c5e33/lib/stdlib/src/gen_server.erl#L1262-L1270)

[^pk-dead]: [Apache Pekko: dead letters](https://github.com/apache/pekko/blob/585dc77b17c02d9b7f8f39505b48403a5e470ea5/docs/src/main/paradox/general/message-delivery-reliability.md#L323-L360)

[^pk-shard]: [Apache Pekko: passivation](https://github.com/apache/pekko/blob/585dc77b17c02d9b7f8f39505b48403a5e470ea5/docs/src/main/paradox/typed/cluster-sharding.md#L313-L327)

[^orl-over]: [Orleans docs: virtual actors](https://github.com/dotnet/docs/blob/25862682b8bbf636580ab70f6b28eb39bac8b08a/docs/orleans/overview.md#L110-L113)

[^orl-act]: [Orleans docs: transparent activation](https://github.com/dotnet/docs/blob/25862682b8bbf636580ab70f6b28eb39bac8b08a/docs/orleans/benefits.md#L27-L31)

[^tmp-send]: [Temporal docs: Signal-With-Start and closed executions](https://github.com/temporalio/documentation/blob/1fbe8730129c7f8f7b46c93de39cb1f85cbcd442/docs/encyclopedia/workflow-message-passing/sending-messages.mdx#L57-L87)

[^tmp-pause]: [Temporal docs: Workflow Pause](https://github.com/temporalio/documentation/blob/1fbe8730129c7f8f7b46c93de39cb1f85cbcd442/docs/encyclopedia/workflow/workflow-pause.mdx#L22-L165)

[^tmp-sched]: [Temporal docs: Schedule pause, catchup window and pause-on-failure](https://github.com/temporalio/documentation/blob/1fbe8730129c7f8f7b46c93de39cb1f85cbcd442/docs/encyclopedia/workflow/schedule.mdx#L185-L264)

[^tmp-status]: [Temporal: failed workflow statuses](https://github.com/temporalio/temporal/blob/27a8c6b8ba594e23f2664f08d59dc4c5255c8c5b/service/history/consts/const.go#L129-L136)

[^az-http]: [Durable Functions docs: HTTP API](https://learn.microsoft.com/en-us/azure/durable-task/durable-functions/durable-functions-http-api)

[^az-event]: [Durable Task docs: external events](https://learn.microsoft.com/en-us/azure/durable-task/common/durable-task-external-events)

[^az-code]: [Durable Task: events while suspended](https://github.com/Azure/durabletask/blob/f806dbee2805852e1a9aa43c480bc5393820c766/src/DurableTask.Core/TaskOrchestrationContext.cs#L613-L657)

[^pgb-jobs]: [pg-boss 12.25.0: retention, cancel and resume](https://github.com/timgit/pg-boss/blob/99a78fd6c060ef7c44501e312a380bee98b6f06a/docs/api/jobs.md#L52-L584)

[^bmq-doc]: [BullMQ: pausing queues](https://github.com/taskforcesh/bullmq/blob/7c58ef60b07ff5ce4eaf6d05dc90a3997479820d/docs/gitbook/guide/workers/pausing-queues.md#L1-L5)

[^bmq-add]: [BullMQ: adding a job to a paused queue](https://github.com/taskforcesh/bullmq/blob/7c58ef60b07ff5ce4eaf6d05dc90a3997479820d/src/commands/addStandardJob-9.lua#L109-L118)

[^cel-rev]: [Celery 5.7.0: revoking tasks](https://github.com/celery/celery/blob/6fcdbf904d410749ad7676d8ff6b1b25d6e19675/docs/userguide/workers.rst#L564-L700)

[^k8s-cron]: [Kubernetes docs: CronJob deadline and suspension](https://github.com/kubernetes/website/blob/7420e6bb42351bac86b577b41cf0aa54e28a4e1a/content/en/docs/concepts/workloads/controllers/cron-jobs.md#L107-L246)

[^k8s-job]: [Kubernetes docs: suspending a Job](https://github.com/kubernetes/website/blob/7420e6bb42351bac86b577b41cf0aa54e28a4e1a/content/en/docs/concepts/workloads/controllers/job.md#L1131-L1158)

[^sd-service]: [systemd 263: exceptions to Restart=](https://github.com/systemd/systemd/blob/43cffb16c8aa4da3a4511c8636e3ec925fab15c3/man/systemd.service.xml#L1037-L1043)

[^sd-ctl]: [systemd 263: systemctl stop and mask](https://github.com/systemd/systemd/blob/43cffb16c8aa4da3a4511c8636e3ec925fab15c3/man/systemctl.xml#L444-L1262)

[^rfc3834]: [RFC 3834 section 2: when to send automatic responses](https://www.rfc-editor.org/rfc/rfc3834#section-2)

[^rfc3463]: [RFC 3463 section 3.3: mailbox status](https://www.rfc-editor.org/rfc/rfc3463#section-3.3)

[^rfc5321]: [RFC 5321 section 6.2: unwanted, unsolicited and attack messages](https://www.rfc-editor.org/rfc/rfc5321#section-6.2)

[^goog]: [Google Workspace help: suspend a user](https://knowledge.workspace.google.com/admin/users/suspend-a-user-temporarily)

[^pfx]: [Postfix: mail on hold](https://github.com/vdukhovni/postfix/blob/fcd289d8fe8fc0a2d22012193f49c2b1b9d56723/postfix/man/man1/postsuper.1#L128-L166)

[^slack-dnd]: [Slack help: pause notifications](https://slack.com/help/articles/214908388-Pause-your-Slack-notifications)

[^slack-ev]: [Slack docs: Events API error handling](https://docs.slack.dev/apis/events-api/)

[^apns]: [Apple docs: sending requests to APNs](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns)

[^fcm]: [Firebase docs: message lifespan](https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan)

[^gha-dis]: [GitHub docs: disabling a workflow](https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows.md#L20-L33)

[^gha-conc]: [GitHub docs: concurrency groups](https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/actions/actions-group-concurrency.md#L1-L32)

[^jen-job]: [Jenkins 2.596: builds of a disabled job](https://github.com/jenkinsci/jenkins/blob/d45767a96c55103e240701ad9a662647ff6158ee/core/src/main/java/jenkins/model/ParameterizedJobMixIn.java#L162-L213)

[^jen-q]: [Jenkins 2.596: queue items during quiet-down](https://github.com/jenkinsci/jenkins/blob/d45767a96c55103e240701ad9a662647ff6158ee/core/src/main/java/hudson/model/Queue.java#L2929-L2933)

[^r-dietpi]: [DietPi forum: Docker service restarts after a stop](https://dietpi.com/forum/t/docker-service-wont-stop/19169)

[^r-button]: [Buttondown: incident 35](https://buttondown.com/blog/incident-0035)

[^r-qiita]: [Qiita: a suspended CronJob on Kubernetes 1.22](https://qiita.com/sekinet/items/c717104fbb9bd74872f0)

[^r-aws]: [Amazon Builders Library: queue backlogs](https://aws.amazon.com/builders-library/avoiding-insurmountable-queue-backlogs/)
