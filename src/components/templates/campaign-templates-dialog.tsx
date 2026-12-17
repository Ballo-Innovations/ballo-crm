"use client";

import { useState } from "react";

import { useVocabulary } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CAMPAIGN_PLAYS } from "@/modules/campaigns/service";
import { playTitleIn } from "@/modules/templates/service";
import { CHANNEL_LABEL } from "@/modules/templates/types";

import type { TemplateWords } from "./template-words";

const CONTENT =
  "bg-card text-ink max-h-[calc(100dvh-32px)] w-[min(600px,calc(100vw-24px))] max-w-none gap-0 overflow-y-auto rounded-[28px] border-0 p-6 sm:max-w-none";
const CHANNELS = ["SMS", "EMAIL", "WHATSAPP"] as const;
type Channel = (typeof CHANNELS)[number];

/**
 * Add campaign templates: pick the campaigns to have messages for, and the channels. Each is a
 * template written for that campaign; ones already here are skipped.
 */
export function CampaignTemplatesDialog({
  open,
  onOpenChange,
  words,
  busy,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  words: TemplateWords;
  busy: boolean;
  onAdd: (keys: string[], channels: Channel[]) => void;
}) {
  const vocabulary = useVocabulary();
  const [keys, setKeys] = useState<string[]>([]);
  const [channels, setChannels] = useState<Channel[]>([...CHANNELS]);
  const [tried, setTried] = useState(false);
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  const missing = !keys.length
    ? "Pick at least one campaign."
    : !channels.length
      ? "Pick at least one channel."
      : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        onOpenChange(next);
        if (!next) setTried(false);
      }}
    >
      <DialogContent className={CONTENT}>
        <DialogTitle className="text-xl font-semibold">Add campaign templates</DialogTitle>
        <DialogDescription className="text-mute mt-1 mb-4 text-sm">
          Pick the campaigns you want messages for. Each gets a ready message on the channels you
          tick, and campaigns you already have messages for are skipped.
        </DialogDescription>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1.5 ml-2 text-sm font-semibold">Campaigns</legend>
          {CAMPAIGN_PLAYS.map((p) => {
            const id = `play-${p.key}`;
            return (
              <div
                key={p.key}
                className="hover:bg-soft flex items-start gap-3 rounded-2xl px-2 py-2"
              >
                <span className="mt-0.5">
                  <KitCheckbox
                    id={id}
                    checked={keys.includes(p.key)}
                    onChange={() => setKeys(toggle(keys, p.key))}
                  />
                </span>
                <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                  <span className="block text-sm font-semibold">{words.playName(p.key)}</span>
                  <span className="text-mute block text-xs leading-snug">
                    {playTitleIn(p.why, vocabulary)}
                  </span>
                </label>
              </div>
            );
          })}
        </fieldset>
        <fieldset className="border-line mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-4">
          <legend className="sr-only">Channels</legend>
          <span className="ml-2 text-sm font-semibold">On</span>
          {CHANNELS.map((c) => {
            const id = `channel-${c}`;
            return (
              <span key={c} className="flex items-center gap-2">
                <KitCheckbox
                  id={id}
                  checked={channels.includes(c)}
                  onChange={() => setChannels(toggle(channels, c))}
                />
                <label htmlFor={id} className="cursor-pointer text-sm">
                  {CHANNEL_LABEL[c]}
                </label>
              </span>
            );
          })}
        </fieldset>
        {tried && missing && (
          <p role="alert" className="text-danger mt-3 ml-2 text-xs font-semibold">
            {missing}
          </p>
        )}
        <div className="mt-5 flex justify-between gap-2.5">
          <AppButton variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </AppButton>
          <AppButton
            loading={busy}
            onClick={() => {
              setTried(true);
              if (missing) return;
              onAdd(keys, channels);
            }}
          >
            {keys.length > 1 ? `Add templates for ${keys.length} campaigns` : "Add templates"}
          </AppButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
