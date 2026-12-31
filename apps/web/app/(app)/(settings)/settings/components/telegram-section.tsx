"use client";

import { useEffect, useState } from "react";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";

import { SettingField } from "@/components/setting-field";
import type {
  TelegramChannelResponse,
  TelegramLinkCodeResponse,
} from "@/lib/api/generated/models";
import {
  useCreateTelegramLinkCode,
  useRemoveTelegramLink,
  useTelegramChannel,
} from "@/lib/services/telegram/queries";

/** An alert, so a failure that comes later is announced. */
function FailureAlert({
  title,
  onRetry,
}: {
  title: string;
  onRetry?: () => void;
}) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      {onRetry && (
        <AlertAction>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}

/** Whether the time of `expiresAt` passed, also while the page stays open. */
function useExpired(expiresAt: string | undefined): boolean {
  const [expired, setExpired] = useState<string>();

  useEffect(() => {
    if (expiresAt === undefined) return;

    const timer = setTimeout(
      () => setExpired(expiresAt),
      Math.max(new Date(expiresAt).getTime() - Date.now(), 0),
    );

    return () => clearTimeout(timer);
  }, [expiresAt]);

  return expiresAt !== undefined && expired === expiresAt;
}

/** The step in Telegram that finishes the link. */
function OpenTelegram({ url }: { url: string }) {
  return (
    <SettingField
      label="Press Start in Telegram"
      description="The link works one time, for 10 minutes. Whoever opens it links their account, so do not share it. This page shows the account when it is linked."
      action={
        <Button
          size="sm"
          nativeButton={false}
          render={
            <a href={url} target="_blank" rel="noopener noreferrer">
              Open Telegram
            </a>
          }
        />
      }
    />
  );
}

function NotLinked({
  code,
  expired,
  isPending,
  onCreate,
}: {
  code: TelegramLinkCodeResponse | undefined;
  expired: boolean;
  isPending: boolean;
  onCreate: () => void;
}) {
  if (code !== undefined && !expired) return <OpenTelegram url={code.url} />;

  return (
    <SettingField
      label={expired ? "The link is too old" : "Not linked"}
      description="Telegram can read each message of a bot chat, in both directions. A message from there works in the permission mode Default."
      action={
        <Button
          variant="outline"
          size="sm"
          disabled={isPending}
          onClick={onCreate}
        >
          {expired ? "Get a new link" : "Link Telegram"}
        </Button>
      }
    />
  );
}

/** The section's loading state, also shown while the page reads its data on
 *  the server. */
export function TelegramSectionLoading() {
  return (
    <Card>
      <CardContent>
        <Skeleton className="h-16 w-full" />
      </CardContent>
    </Card>
  );
}

const NO_BOT =
  "This Stead has no Telegram bot. Its operator can add one in the configuration.";

const NOT_READY =
  "Stead has not reached Telegram yet. Come back in a minute, or ask the operator.";

function Linked({
  name,
  botUsername,
  isPending,
  onRemove,
}: {
  name: string;
  botUsername: string;
  isPending: boolean;
  onRemove: () => void;
}) {
  return (
    <SettingField
      label={`Linked to ${name}`}
      description={`Send a message to @${botUsername}. The bot also takes /new and /unlink.`}
      action={
        <Button
          variant="outline"
          size="sm"
          disabled={isPending}
          onClick={onRemove}
        >
          Remove link
        </Button>
      }
    />
  );
}

/** The link of an owner, and the change that failed last. */
function LinkControls({
  channel,
  botUsername,
  create,
  expired,
}: {
  channel: TelegramChannelResponse;
  botUsername: string;
  create: ReturnType<typeof useCreateTelegramLinkCode>;
  expired: boolean;
}) {
  const remove = useRemoveTelegramLink();

  const failure = [
    create.isError ? "Could not get a link. Try again." : undefined,
    remove.isError ? "Could not remove the link. Try again." : undefined,
  ].find((message) => message !== undefined);

  return (
    <div className="space-y-4">
      {channel.link ? (
        <Linked
          name={channel.link.displayName}
          botUsername={botUsername}
          isPending={remove.isPending}
          onRemove={() => {
            create.reset();
            remove.mutate();
          }}
        />
      ) : (
        <NotLinked
          code={create.data}
          expired={expired}
          isPending={create.isPending}
          onCreate={() => create.mutate()}
        />
      )}
      {failure !== undefined && <FailureAlert title={failure} />}
    </div>
  );
}

/**
 * The owner's own Telegram account: what Telegram can read, the one-time link,
 * and its removal. The link is made in Telegram, so the page reads the state
 * again while a link is open.
 *
 * @summary links the owner's Telegram account
 */
export function TelegramSection() {
  const create = useCreateTelegramLinkCode();
  const expired = useExpired(create.data?.expiresAt);
  const waiting = create.data !== undefined && !expired;

  const { data, isError, refetch } = useTelegramChannel({ waiting });

  if (!data) {
    return isError ? (
      <FailureAlert
        title="Could not load your Telegram settings."
        onRetry={() => void refetch()}
      />
    ) : (
      <TelegramSectionLoading />
    );
  }

  if (data.botUsername === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {data.available ? NOT_READY : NO_BOT}
      </p>
    );
  }

  return (
    <Card>
      <CardContent>
        <LinkControls
          channel={data}
          botUsername={data.botUsername}
          create={create}
          expired={expired}
        />
      </CardContent>
    </Card>
  );
}
