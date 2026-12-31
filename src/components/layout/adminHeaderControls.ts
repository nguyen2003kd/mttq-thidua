/**
 * Nút kích hoạt thông báo và tài khoản trong AppLayout, chỉ dùng cho ADMIN.
 * Icon thông báo dùng màu chủ đạo trên header trắng.
 */
export const adminNotificationTriggerClassName =
  'relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-primary transition-colors hover:text-primary/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary data-[popup-open]:text-primary/75';

export const adminAccountTriggerClassName =
  'flex h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[6px] border border-primary bg-primary px-3 text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary data-[popup-open]:bg-primary/90 sm:min-w-0';
