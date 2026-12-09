"use client";

import type { ReactElement, ReactNode } from "react";
import { type ChatMemberEntry, ChatMemberSection } from "./chat-members";
import { ChatMessageFooter } from "./chat-message-layout";

export type ChatMessageInfoProps = {
  message: ReactNode;
  metadata: ReactNode;
  groups: readonly {
    id: string;
    label: string;
    icon?: ReactNode;
    members: readonly ChatMemberEntry[];
  }[];
};

export function ChatMessageInfo({
  message,
  metadata,
  groups,
}: ChatMessageInfoProps): ReactElement {
  return (
    <div data-slot="chat-message-info">
      <div className="mb-[calc(28px*var(--ds-vertical-space-scale,1.25))] flex flex-col items-end gap-x-1 gap-y-[var(--ds-vspace-1)]">
        <div className="w-fit min-w-0 max-w-[83%]">{message}</div>
        <ChatMessageFooter>{metadata}</ChatMessageFooter>
      </div>
      <div className="flex flex-col gap-x-7 gap-y-[calc(28px*var(--ds-vertical-space-scale,1.25))]">
        {groups.map((group) => (
          <ChatMemberSection
            key={group.id}
            label={group.label}
            heading={
              <>
                {group.icon}
                {group.label}
              </>
            }
            members={group.members}
          />
        ))}
      </div>
    </div>
  );
}
