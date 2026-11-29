import { revalidateSite } from "@/app/sites/[siteId]/actions";
import { messages } from "@/lib/messages";
import { MAX_BACKGROUND_ATTEMPTS, type RevalidationStatus } from "@/lib/revalidation";
import { ActionButton } from "./action-button";

const timeFormat = new Intl.DateTimeFormat("pt-BR", {
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

export function RevalidationBanner({
  siteId,
  status,
}: {
  siteId: string;
  status: RevalidationStatus;
}) {
  if (!status.pending) return null;
  return (
    <div className="banner" role="region" aria-label="Atualização pendente">
      <p>{messages.revalidation.pending}</p>
      <p>
        {status.nextAttemptAt
          ? messages.revalidation.nextAttempt(
              timeFormat.format(status.nextAttemptAt),
              status.attempts,
              MAX_BACKGROUND_ATTEMPTS,
            )
          : messages.revalidation.gaveUp(MAX_BACKGROUND_ATTEMPTS)}
      </p>
      {status.error ? (
        <p className="muted">{messages.revalidation.lastError(status.error)}</p>
      ) : null}
      <ActionButton
        action={revalidateSite.bind(null, siteId)}
        label={messages.revalidation.retry}
        pendingLabel={messages.revalidation.retrying}
      />
    </div>
  );
}
