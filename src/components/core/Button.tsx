/* eslint-disable react-refresh/only-export-components */
import { useCan, useCanCriteria } from '@/hooks/useAuth';
import type { Action, CriteriaAction } from '@/lib/rbac';
import type { ScoreState, Scope } from '@/types/rbac';
import { Button as BaseButton, buttonVariants } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { VariantProps } from 'class-variance-authority';
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';

export interface ButtonProps
  extends Omit<ComponentPropsWithoutRef<typeof BaseButton>, 'variant' | 'size'>,
    VariantProps<typeof buttonVariants> {
  action?: Action;
  /** Quyền riêng cho tài nguyên Bảng tiêu chí. */
  criteriaAction?: CriteriaAction;
  state?: ScoreState;
  scope?: Scope;
  fallback?: ReactNode;
  /** Lý do hiện khi nút đang bị khóa. */
  disabledReason?: ReactNode;
  hideWhen?: boolean;
}

const ACTION_VARIANTS: Partial<Record<Action, NonNullable<ButtonProps['variant']>>> = {
  create: 'success',
  edit: 'edit',
  delete: 'destructive',
  view: 'info',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ action, criteriaAction, state, scope, fallback, disabledReason, hideWhen, ...props }, ref) {
  const can = useCan();
  const canCriteria = useCanCriteria();
  if (hideWhen) return null;
  const isFullWidth = typeof props.className === 'string' && /(?:^|\s)!?w-full(?:\s|$)/.test(props.className);

  if (action && !can(action, { state, scope })) {
    return fallback ? <>{fallback}</> : null;
  }

  if (criteriaAction && !canCriteria(criteriaAction)) {
    return fallback ? <>{fallback}</> : null;
  }

  const button = <BaseButton ref={ref} {...props} variant={props.variant ?? (action ? ACTION_VARIANTS[action] : undefined)} />;
  const reason = disabledReason
    ?? (typeof props.title === 'string' ? props.title : 'Thao tác hiện chưa khả dụng.');

  // Giữ wrapper ổn định cả khi nút đổi từ disabled sang enabled. Native disabled
  // button không nhận hover/focus, nên span là trigger để vẫn đọc được lý do.
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={`inline-flex cursor-not-allowed ${isFullWidth ? 'w-full' : ''}`} />}>
        {button}
      </TooltipTrigger>
      {props.disabled && <TooltipContent className="max-w-sm whitespace-normal break-words">{reason}</TooltipContent>}
    </Tooltip>
  );
});

export { buttonVariants };
