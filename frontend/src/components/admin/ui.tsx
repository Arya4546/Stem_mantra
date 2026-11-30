"use client";

import * as Dialog from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import {
  Children,
  forwardRef,
  isValidElement,
  useId,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";

// ── Buttons ──────────────────────────────────────────────────────────

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "dark";
const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-orange-500 text-white hover:bg-orange-600 shadow-sm shadow-orange-500/20 disabled:bg-orange-300",
  secondary: "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 hover:border-slate-300 disabled:text-slate-400",
  danger: "bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300",
  ghost: "text-slate-600 hover:bg-slate-100 disabled:text-slate-300",
  dark: "bg-slate-900 text-white hover:bg-black disabled:bg-slate-400",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed whitespace-nowrap",
        size === "sm" ? "h-9 px-3 text-sm" : "h-11 px-4 text-sm",
        buttonVariants[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn("w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors disabled:opacity-40", className)}
      {...rest}
    >
      {children}
    </button>
  );
}

// ── Form fields ──────────────────────────────────────────────────────

export function Field({
  label,
  hint,
  error,
  count,
  max,
  required,
  children,
  htmlFor,
  className,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  count?: number;
  max?: number;
  required?: boolean;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-sm font-semibold text-slate-700">
          {label}
          {required && <span className="text-red-500"> *</span>}
        </label>
        {max !== undefined && count !== undefined && (
          <span className={cn("text-xs tabular-nums", count > max ? "text-red-600 font-semibold" : count > max * 0.9 ? "text-amber-600" : "text-slate-400")}>
            {count}/{max}
          </span>
        )}
      </div>
      {children}
      {error ? <p className="text-xs font-medium text-red-600">{error}</p> : hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

const inputBase =
  "w-full rounded-xl border bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:outline-none focus:ring-2 focus:ring-orange-400/60 focus:border-orange-400 disabled:bg-slate-50 disabled:text-slate-500";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input(
  { className, invalid, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(inputBase, "h-11", invalid ? "border-red-400" : "border-slate-200", className)} aria-invalid={invalid || undefined} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea(
  { className, invalid, rows = 4, ...rest },
  ref,
) {
  return <textarea ref={ref} rows={rows} className={cn(inputBase, "py-2.5 resize-y min-h-[44px] leading-relaxed", invalid ? "border-red-400" : "border-slate-200", className)} aria-invalid={invalid || undefined} {...rest} />;
});

// ── Select (styled dropdown) ─────────────────────────────────────────
// Same API as a native <select> (value, onChange(e) with e.target.value, <option> children), so pages
// don't change, but the popup is ours: the browser's native list can't be styled.

interface OptionData {
  value: string;
  label: ReactNode;
  text: string;
  disabled: boolean;
}

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

function readOptions(children: ReactNode): OptionData[] {
  const out: OptionData[] = [];
  Children.toArray(children).forEach((child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>;
    if (el.type === "option") {
      const text = textOf(el.props.children);
      out.push({ value: String(el.props.value ?? text), label: el.props.children, text, disabled: Boolean(el.props.disabled) });
    } else if (el.props.children) {
      out.push(...readOptions(el.props.children)); // fragments / optgroups
    }
  });
  return out;
}

type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value" | "size"> & {
  value?: string;
  onChange?: (e: ChangeEvent<HTMLSelectElement>) => void;
  invalid?: boolean;
  size?: "sm" | "md";
};

export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select(
  { className, invalid, children, value = "", onChange, disabled, id, size = "md", "aria-label": ariaLabel, name },
  ref,
) {
  const options = useMemo(() => readOptions(children), [children]);
  const current = options.find((o) => o.value === value);
  // A disabled "" option is a placeholder ("Choose a role…"): show it muted.
  const placeholder = !current || (current.value === "" && current.disabled);
  const [open, setOpen] = useState(false);

  const choose = (v: string) => {
    if (v === value) return;
    const target = { value: v, name } as HTMLSelectElement;
    onChange?.({ target, currentTarget: target } as ChangeEvent<HTMLSelectElement>);
  };

  return (
    <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
      <Menu.Trigger
        ref={ref}
        id={id}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        className={cn(
          inputBase,
          "group flex items-center justify-between gap-2 text-left",
          size === "sm" ? "h-8 px-2.5 text-xs rounded-lg" : "h-11",
          invalid ? "border-red-400" : "border-slate-200 hover:border-slate-300",
          "data-[state=open]:border-orange-400 data-[state=open]:ring-2 data-[state=open]:ring-orange-400/40",
          className,
        )}
      >
        <span className={cn("truncate", placeholder ? "text-slate-400" : "text-slate-900")}>{current?.label ?? "Select…"}</span>
        <ChevronDown className={cn("flex-shrink-0 text-slate-400 transition-transform group-data-[state=open]:rotate-180 group-data-[state=open]:text-orange-500", size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4")} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-[120] min-w-[var(--radix-dropdown-menu-trigger-width)] max-w-[min(24rem,calc(100vw-24px))] max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10 data-[state=open]:animate-scale-in origin-[var(--radix-dropdown-menu-content-transform-origin)]"
        >
          <Menu.RadioGroup value={value} onValueChange={choose}>
            {options.map((o) => (
              <Menu.RadioItem
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                textValue={o.text}
                className={cn(
                  "flex cursor-pointer select-none items-center justify-between gap-3 rounded-lg px-3 outline-none",
                  size === "sm" ? "py-1.5 text-xs" : "py-2 text-sm",
                  "text-slate-700 data-[highlighted]:bg-orange-50 data-[highlighted]:text-orange-700",
                  "data-[state=checked]:font-semibold data-[state=checked]:text-orange-600",
                  "data-[disabled]:cursor-not-allowed data-[disabled]:text-slate-300 data-[disabled]:bg-transparent",
                )}
              >
                <span className="truncate">{o.label}</span>
                <Menu.ItemIndicator>
                  <Check className="w-4 h-4" />
                </Menu.ItemIndicator>
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
});

// ── Date input (styled calendar) ─────────────────────────────────────
// value / min / max are "YYYY-MM-DD" (local date) or "".

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const shortDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" });

export function DateInput({
  value,
  onChange,
  min,
  max,
  placeholder = "Any date",
  className,
  id,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  className?: string;
  id?: string;
  "aria-label"?: string;
}) {
  const selected = fromIso(value);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => {
    const d = selected ?? new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const today = toIso(new Date());

  const days = useMemo(() => {
    const first = new Date(view.getFullYear(), view.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7; // Monday first
    return Array.from({ length: 42 }, (_, i) => new Date(view.getFullYear(), view.getMonth(), 1 - offset + i));
  }, [view]);

  const outOfRange = (iso: string) => Boolean((min && iso < min) || (max && iso > max));
  const pick = (iso: string) => {
    onChange(iso);
    setOpen(false);
  };
  const shift = (months: number) => setView((v) => new Date(v.getFullYear(), v.getMonth() + months, 1));

  return (
    <Menu.Root
      open={open}
      onOpenChange={(o) => {
        if (o) {
          const d = selected ?? fromIso(max ?? "") ?? new Date();
          setView(new Date(d.getFullYear(), d.getMonth(), 1));
        }
        setOpen(o);
      }}
      modal={false}
    >
      <div className={cn("relative", className)}>
        <Menu.Trigger
          id={id}
          aria-label={ariaLabel}
          className={cn(
            inputBase,
            "group h-full min-h-[2.5rem] flex items-center gap-2 text-left border-slate-200 hover:border-slate-300",
            value && "pr-9",
            "data-[state=open]:border-orange-400 data-[state=open]:ring-2 data-[state=open]:ring-orange-400/40",
          )}
        >
          <CalendarDays className="w-4 h-4 flex-shrink-0 text-slate-400 group-data-[state=open]:text-orange-500" />
          <span className={cn("truncate", selected ? "text-slate-900" : "text-slate-400")}>{selected ? shortDate.format(selected) : placeholder}</span>
        </Menu.Trigger>
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={`Clear ${ariaLabel ?? "date"}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <Menu.Portal>
        <Menu.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-[120] w-[18rem] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl shadow-slate-900/10 data-[state=open]:animate-scale-in origin-[var(--radix-dropdown-menu-content-transform-origin)]"
        >
          <div className="flex items-center justify-between mb-2">
            <button type="button" onClick={() => shift(-1)} className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100" aria-label="Previous month">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm font-semibold text-slate-800">{monthLabel.format(view)}</span>
            <button type="button" onClick={() => shift(1)} className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100" aria-label="Next month">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {WEEKDAYS.map((d) => (
              <span key={d} className="text-[11px] font-semibold uppercase text-slate-400 py-1">
                {d}
              </span>
            ))}
            {days.map((d) => {
              const iso = toIso(d);
              const inMonth = d.getMonth() === view.getMonth();
              const isSelected = iso === value;
              const disabled = outOfRange(iso);
              return (
                <button
                  key={iso}
                  type="button"
                  disabled={disabled}
                  onClick={() => pick(iso)}
                  aria-label={shortDate.format(d)}
                  aria-pressed={isSelected}
                  className={cn(
                    "h-9 rounded-lg text-sm tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400",
                    isSelected
                      ? "bg-orange-500 text-white font-semibold shadow-sm shadow-orange-500/30"
                      : disabled
                        ? "text-slate-300 cursor-not-allowed"
                        : inMonth
                          ? "text-slate-700 hover:bg-orange-50 hover:text-orange-700"
                          : "text-slate-400 hover:bg-slate-50",
                    !isSelected && iso === today && "ring-1 ring-inset ring-orange-300 font-semibold",
                  )}
                >
                  {d.getDate()}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={() => pick("")} className="text-xs font-semibold text-slate-500 hover:text-slate-800 px-2 py-1 rounded-md hover:bg-slate-100">
              Clear
            </button>
            <button
              type="button"
              disabled={outOfRange(today)}
              onClick={() => pick(today)}
              className="text-xs font-semibold text-orange-600 hover:text-orange-700 px-2 py-1 rounded-md hover:bg-orange-50 disabled:text-slate-300 disabled:hover:bg-transparent"
            >
              Today
            </button>
          </div>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-semibold text-slate-700 cursor-pointer">
          {label}
        </label>
        {description && <p className="text-xs text-slate-500 mt-0.5">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative flex-shrink-0 w-11 h-6 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 disabled:opacity-50",
          checked ? "bg-orange-500" : "bg-slate-300",
        )}
      >
        <span className={cn("absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform", checked && "translate-x-5")} />
      </button>
    </div>
  );
}

// ── Layout helpers ───────────────────────────────────────────────────

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">{title}</h1>
        {description && <p className="text-sm text-slate-500 mt-1">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("bg-white rounded-2xl border border-slate-200/80 shadow-sm", className)}>{children}</div>;
}

export function Badge({ tone = "slate", children, className }: { tone?: "slate" | "green" | "orange" | "red" | "blue" | "amber" | "purple"; children: ReactNode; className?: string }) {
  const tones = {
    slate: "bg-slate-100 text-slate-700",
    green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    orange: "bg-orange-50 text-orange-700 ring-orange-200",
    red: "bg-red-50 text-red-700 ring-red-200",
    blue: "bg-sky-50 text-sky-700 ring-sky-200",
    amber: "bg-amber-50 text-amber-700 ring-amber-200",
    purple: "bg-violet-50 text-violet-700 ring-violet-200",
  };
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ring-transparent", tones[tone], className)}>{children}</span>;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("w-5 h-5 animate-spin text-orange-500", className)} />;
}

export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-20 text-sm text-slate-500">
      <Spinner /> {label}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-16 px-6">
      {icon && <div className="w-14 h-14 rounded-2xl bg-orange-50 text-orange-500 flex items-center justify-center mb-4">{icon}</div>}
      <p className="font-semibold text-slate-800">{title}</p>
      {description && <p className="text-sm text-slate-500 mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-16 px-6">
      <p className="font-semibold text-red-700">{message}</p>
      {onRetry && (
        <Button variant="secondary" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function PaginationBar({ page, totalPages, total, onPage }: { page: number; totalPages: number; total: number; onPage: (page: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 text-sm text-slate-600">
      <span>
        Page {page} of {totalPages} · {total} total
      </span>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}

// ── Dialogs ──────────────────────────────────────────────────────────

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const widths = { sm: "max-w-md", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-slate-900/50 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
        <Dialog.Content
          className={cn(
            "fixed z-[101] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-1.5rem)] max-h-[calc(100dvh-1.5rem)] flex flex-col bg-white rounded-2xl shadow-2xl focus:outline-none data-[state=open]:animate-scale-in origin-[var(--radix-dropdown-menu-content-transform-origin)]",
            widths[size],
          )}
          onInteractOutside={(e) => {
            // don't lose a half-filled form to a stray click
            if (footer) e.preventDefault();
          }}
        >
          <div className="flex items-start justify-between gap-4 px-5 sm:px-6 pt-5 pb-3">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-bold text-slate-900">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="text-sm text-slate-500 mt-0.5">{description}</Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">{title}</Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <IconButton label="Close" className="-mr-2 -mt-1">
                <X className="w-5 h-5" />
              </IconButton>
            </Dialog.Close>
          </div>
          {children && <div className="px-5 sm:px-6 pb-5 overflow-y-auto min-h-0">{children}</div>}
          {footer && <div className="flex flex-wrap justify-end gap-2 px-5 sm:px-6 py-4 border-t border-slate-100 bg-slate-50/60 rounded-b-2xl">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Delete",
  tone = "danger",
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  tone?: "danger" | "primary";
  onConfirm: () => Promise<void> | void;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={tone}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onOpenChange(false);
              } catch {
                /* the caller shows the error */
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}
