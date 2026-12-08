"use client";

// "New workspace" from the sidebar's workspace menu (design option B, a multi-step modal that
// grows): a small dialog asks for the company's name, then grows to nearly the whole screen and
// runs the same setup chat as sign-up, with the steps along the top. The app behind it stays on
// the current workspace until setup is finished; "Finish later" closes it and keeps the answers.

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { SetupChat } from "@/app/onboarding/setup-chat";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  createWorkspaceAction,
  finishWorkspaceAction,
  workspaceChatTurnAction,
} from "@/modules/organisations/actions";
import type { ChatState } from "@/modules/onboarding/chat-service";

/** The setup chat's steps (ChatState.step 0 to 3), after the name. */
const STEPS = ["Name", "What you do", "Who you serve", "Website", "Review"] as const;

type Created = { id: string; name: string; chat: ChatState };

export function NewWorkspaceDialog({
  open,
  onOpenChange,
  current,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The workspace the app is on now, for "Finish later". */
  current: string;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [step, setStep] = useState({ at: 0, done: false });
  const [pending, start] = useTransition();
  const onStep = useCallback((at: number, done: boolean) => setStep({ at, done }), []);

  function reset() {
    setName("");
    setError(null);
    setCreated(null);
    setStep({ at: 0, done: false });
  }

  function close() {
    const was = created;
    onOpenChange(false);
    // The new workspace is in the menu now; its setup carries on when it is opened.
    if (was) {
      notify.success(`${was.name} is saved. Open it from the workspace menu to finish setup.`);
      router.refresh();
    }
    setTimeout(reset, 300);
  }

  function create(e: React.FormEvent) {
    e.preventDefault();
    const company = name.trim();
    if (company.length < 2) {
      setError("Enter the company name (2 characters or more).");
      return;
    }
    setError(null);
    start(async () => {
      const res = await createWorkspaceAction({ company });
      if (!res.ok) {
        setError(res.error.fields?.company ?? res.error.message);
        return;
      }
      setCreated(res.data);
    });
  }

  const big = !!created;
  const id = created?.id;

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent
        showCloseButton={false}
        data-testid="new-workspace"
        data-stage={big ? "setup" : "name"}
        onInteractOutside={(e) => big && e.preventDefault()}
        className={cn(
          "bg-card text-ink block gap-0 overflow-hidden border-0 p-0 ring-0 sm:max-w-none",
          "transition-[width,height,border-radius] duration-500 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none",
          big
            ? "h-[calc(100dvh-24px)] w-[calc(100vw-24px)] max-w-none rounded-[28px] md:h-[calc(100dvh-48px)] md:w-[calc(100vw-48px)]"
            : "h-auto w-[min(440px,calc(100vw-32px))] max-w-none rounded-[28px]",
        )}
      >
        {!big ? (
          <form onSubmit={create} noValidate className="p-6">
            <DialogTitle className="text-[22px] font-bold">New workspace</DialogTitle>
            <DialogDescription className="text-mute mt-1.5 text-[13.5px] leading-normal">
              A separate CRM with its own accounts, deals and team. You will be its admin, on a
              14-day trial. Brutus helps you set it up next.
            </DialogDescription>
            <label htmlFor="new-workspace-name" className="mt-5 mb-1.5 block text-[13px] font-semibold">
              Company name
            </label>
            <input
              id="new-workspace-name"
              name="company"
              autoFocus
              autoComplete="organization"
              maxLength={120}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              aria-invalid={!!error}
              aria-describedby={error ? "new-workspace-error" : undefined}
              placeholder="For example Kafue Agro"
              className={cn(
                "bg-soft focus:bg-card placeholder:text-mute h-[50px] w-full rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none focus:border-ink",
                error && "border-danger focus:border-danger",
              )}
            />
            {error && (
              <p id="new-workspace-error" role="alert" className="text-danger mt-1.5 ml-1.5 text-[13px]">
                {error}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <AppButton variant="ghost" onClick={close} disabled={pending}>
                Cancel
              </AppButton>
              <AppButton type="submit" loading={pending}>
                {pending ? "Creating" : "Create workspace"}
              </AppButton>
            </div>
          </form>
        ) : (
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
              <DialogTitle className="truncate text-[15px] font-bold">
                Setting up {created.name}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Answer Brutus to set up {created.name}. {current} stays as it is.
              </DialogDescription>
              <ol aria-label="Setup steps" className="hidden items-center gap-1.5 md:flex">
                {STEPS.map((label, i) => {
                  const at = step.done ? STEPS.length - 1 : step.at + 1;
                  const state = i < at ? "ok" : i === at ? "on" : "todo";
                  return (
                    <li
                      key={label}
                      aria-current={state === "on" ? "step" : undefined}
                      className={cn(
                        "flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold",
                        state === "ok" && "bg-signal text-signal-fg",
                        state === "on" && "bg-ink text-shell",
                        state === "todo" && "bg-soft text-mute",
                      )}
                    >
                      {state === "ok" && <Check aria-hidden className="size-3" />}
                      {label}
                    </li>
                  );
                })}
              </ol>
            </div>
            <div className="min-h-0 flex-1">
              <SetupChat
                embedded
                initial={created.chat}
                company={created.name}
                onStep={onStep}
                onLater={close}
                turn={(input) => workspaceChatTurnAction(created.id, input)}
                finish={() => finishWorkspaceAction(id!)}
              />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
