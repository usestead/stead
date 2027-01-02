import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";

export function HistoryUnavailable({ retry }: { retry: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 items-center px-5 py-12">
      <Alert variant="destructive">
        <AlertTitle>Messages unavailable</AlertTitle>
        <AlertDescription>
          This chat&apos;s messages could not be loaded.
        </AlertDescription>
        <AlertAction>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}

export function TargetUnavailable() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 items-center px-5 py-12">
      <Alert variant="destructive">
        <AlertTitle>Message unavailable</AlertTitle>
        <AlertDescription>
          This message is no longer available in this chat.
        </AlertDescription>
      </Alert>
    </div>
  );
}

export function ChatMarkdownUnavailable({ retry }: { retry: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 items-center px-5 py-12">
      <Alert variant="destructive">
        <AlertTitle>Messages unavailable</AlertTitle>
        <AlertDescription>
          Message rendering could not be loaded.
        </AlertDescription>
        <AlertAction>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
