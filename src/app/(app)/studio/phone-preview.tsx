import { cn } from "@/lib/utils";

/** A phone showing the message as one bubble, the way the person will see it. */
export function PhonePreview({
  channel,
  sender,
  text,
  button,
}: {
  channel: "sms" | "whatsapp";
  sender: string;
  text: string;
  button?: string;
}) {
  const wa = channel === "whatsapp";
  return (
    <div className="mx-auto w-full max-w-[290px] rounded-[38px] bg-[#111] p-2.5 shadow-lg">
      <div
        className={cn(
          "flex min-h-[420px] flex-col rounded-[30px] px-3 pt-3 pb-5",
          wa ? "bg-[#efe7dd]" : "bg-white",
        )}
      >
        <div className="mx-auto mb-3 h-1.5 w-16 rounded-full bg-black/15" aria-hidden />
        <p className="text-center text-[13px] font-semibold text-black">{sender}</p>
        <p className="mb-3 text-center text-[11px] text-black/45">Today</p>
        {text ? (
          <div
            className={cn(
              "max-w-[88%] rounded-[18px] px-3 py-2 text-[13.5px] leading-snug whitespace-pre-wrap text-black",
              wa
                ? "self-start rounded-tl-[4px] bg-white shadow-sm"
                : "self-start rounded-bl-[4px] bg-[#e9e9eb]",
            )}
          >
            {text}
            {wa && button && (
              <span className="mt-2 block border-t border-black/10 pt-2 text-center font-semibold text-[#1a73e8]">
                {button}
              </span>
            )}
          </div>
        ) : (
          <p className="mt-10 text-center text-[13px] text-black/45">
            Your message appears here as you type.
          </p>
        )}
      </div>
    </div>
  );
}
