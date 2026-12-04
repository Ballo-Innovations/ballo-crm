-- E13-05: admins are told once when a connected channel's token is about to expire or is refused.
ALTER TYPE "NotificationKind" ADD VALUE 'CHANNEL_NEEDS_ATTENTION';
