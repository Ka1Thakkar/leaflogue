import { useId, useLayoutEffect, useRef, useState } from "react";
import { useChartTip } from "./tip";
import { Icon, type IconName } from "./icons";
import type { AnchorHTMLAttributes, ComponentPropsWithoutRef, ComponentType, CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";

/**
 * The shared stat-sheet interface used by the Leaflogue desktop app and its
 * web apps. Components carry structure and accessibility; ui.css carries the
 * look, derived from whichever theme is active. Icons use the shared paths
 * and named adapters so both apps keep the same visual weight.
 */

function cx(...names: readonly (string | false | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

/**
 * How an app renders an in-app link. Plain anchors by default; a framework
 * passes its own (Next's `Link`, for example) so navigation stays client-side.
 */
export type LinkComponent = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { readonly href: string }>;

/** External web destinations open separately; paths, fragments, and mail links stay unchanged. */
export function externalLinkProps(href?: string) {
  return /^(https?:)?\/\//iu.test(href ?? "")
    ? { target: "_blank", rel: "noopener noreferrer" } as const
    : {};
}

const Anchor: LinkComponent = (props) => <a {...externalLinkProps(props.href)} {...props} />;

export interface Crumb {
  readonly label: string;
  readonly href?: string;
}

export function AppHeader({ crumbs = [], titleBar = false, start, children, link: Link = Anchor }: {
  readonly link?: LinkComponent;
  /** Placed before the breadcrumb, such as the sidebar toggle while the sidebar is hidden. */
  readonly start?: ReactNode;
  readonly crumbs?: readonly Crumb[];
  /** The bar stands in for the window's title bar: its empty space drags the window. */
  readonly titleBar?: boolean;
  /** Search, status, and actions, placed at the end of the bar. */
  readonly children?: ReactNode;
}) {
  return (
    <header className="ui-header" data-title-bar={titleBar ? "" : undefined}>
      {start && <div className="ui-header-start">{start}</div>}
      {crumbs.length > 0 && (
        <nav className="ui-crumbs" aria-label="Breadcrumb">
          {crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1;
            return (
              <span key={`${index}:${crumb.label}`} style={{ display: "contents" }}>
                {index > 0 && <span aria-hidden="true">/</span>}
                {last || !crumb.href
                  ? <span aria-current={last ? "page" : undefined}>{crumb.label}</span>
                  : <Link href={crumb.href}>{crumb.label}</Link>}
              </span>
            );
          })}
        </nav>
      )}
      <div className="ui-header-end">{children}</div>
    </header>
  );
}

export interface RailItem {
  readonly href: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly current?: boolean;
  /** A small count on the icon, such as changes waiting for review. */
  readonly badge?: number;
  /** Sits apart from the main destinations: after a gap, or at the bottom. */
  readonly placement?: "gap" | "end";
  /** Left out of the phone tab bar, where only the main destinations fit. */
  readonly hideOnPhone?: boolean;
  /** The keys that open it, e.g. "⌘1": shown while the modifier is held. */
  readonly shortcut?: string;
}

/**
 * A shortcut's keys, shown beside its control only while the modifier key is
 * held (the root carries `data-key-hints` then), so the keys are there when
 * someone reaches for them and out of the way otherwise.
 */
export function KeyHint({ keys }: { readonly keys?: string | undefined }) {
  // Which modifiers it uses, so holding any of them shows it and holding more narrows to the shortcuts that use them all.
  if (!keys) return null;
  const adds = {
    ...(/⌘|cmd|meta/iu.test(keys) ? { "data-meta": "" } : {}),
    ...(/⌃|ctrl|control/iu.test(keys) ? { "data-ctrl": "" } : {}),
    ...(/⇧|shift/iu.test(keys) ? { "data-shift": "" } : {}),
    ...(/⌥|alt|option/iu.test(keys) ? { "data-alt": "" } : {}),
  };
  return <kbd className="ui-key-hint" aria-hidden="true" {...adds}>{keys}</kbd>;
}

/** The icon rail on the left; on phones it becomes a labelled tab bar along the bottom. */
/** How wide an expanded rail may be dragged, in pixels. */
export const RAIL_WIDTH = { min: 224, max: 360, default: 240 } as const;
/** Dragging an expanded rail narrower than this folds it back to icons. */
const RAIL_COLLAPSE_AT = 120;

/** Shows or hides the sidebar; it sits in the sidebar's head, or in the page header while the sidebar is hidden. */
export function RailToggle({ expanded, onExpandedChange, shortcut, ariaShortcut }: {
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  /** The shortcut as shown in the tooltip, e.g. "⌘B". */
  readonly shortcut?: string;
  /** The same keys as `aria-keyshortcuts` spells them, e.g. "Meta+B". */
  readonly ariaShortcut?: string;
}) {
  const label = expanded ? "Hide sidebar" : "Show sidebar";
  return (
    <button
      type="button"
      className="ui-rail-toggle"
      aria-expanded={expanded}
      aria-label={label}
      aria-keyshortcuts={ariaShortcut}
      title={`${label}${shortcut ? ` (${shortcut})` : ""}`}
      onClick={() => onExpandedChange(!expanded)}
    >
      <Icon name="sidebar" size={16} />
      <KeyHint keys={shortcut} />
    </button>
  );
}

export interface RailBrand {
  readonly label: string;
  readonly href: string;
  /** The mark shown alone while the rail is collapsed. */
  readonly icon: ReactNode;
}

export function NavRail({ items, label = "Main", brand, inset, onSelect, link: Link = Anchor, expanded = false, width = RAIL_WIDTH.default, onExpandedChange, onWidthChange, toggleShortcut, toggleAriaShortcut }: {
  readonly link?: LinkComponent;
  /** The app's name and mark at the top of the rail; the mark alone while collapsed. */
  readonly brand?: RailBrand;
  /** Leaves room for window controls drawn over the rail's top, such as macOS traffic lights. */
  readonly inset?: "traffic-lights";
  readonly items: readonly RailItem[];
  readonly label?: string;
  /** Called on click; return true to handle it in place of following the link (for example, to open a dialog). */
  readonly onSelect?: (href: string) => boolean;
  /** Shows each destination's name beside its icon. */
  readonly expanded?: boolean;
  /** The expanded rail's width in pixels, kept between `RAIL_WIDTH.min` and `.max`. */
  readonly width?: number;
  /** Given, the rail offers a button at its top to hide it. Hidden, it is gone on wide screens (offer a `RailToggle` elsewhere); phones keep the tab bar. */
  readonly onExpandedChange?: (expanded: boolean) => void;
  /** Given, the expanded rail's edge can be dragged, or moved with the arrow keys, to resize it. */
  readonly onWidthChange?: (width: number) => void;
  /** The toggle's shortcut as shown in its tooltip, e.g. "⌘B". */
  readonly toggleShortcut?: string;
  /** The same keys as `aria-keyshortcuts` spells them, e.g. "Meta+B". */
  readonly toggleAriaShortcut?: string;
}) {
  const clamped = Math.round(Math.min(RAIL_WIDTH.max, Math.max(RAIL_WIDTH.min, width)));
  const [dragging, setDragging] = useState(false);

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const left = handle.parentElement!.getBoundingClientRect().left;
    handle.setPointerCapture(event.pointerId);
    setDragging(true);
    let open = expanded;
    const move = (moved: PointerEvent) => {
      const next = moved.clientX - left;
      if (next < RAIL_COLLAPSE_AT) {
        if (open) onExpandedChange?.(open = false);
        return;
      }
      if (!open) onExpandedChange?.(open = true);
      onWidthChange?.(Math.round(Math.min(RAIL_WIDTH.max, Math.max(RAIL_WIDTH.min, next))));
    };
    const stop = () => {
      setDragging(false);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }

  function resizeWithKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 48 : 16;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onExpandedChange?.(!expanded);
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    if (!expanded) {
      if (event.key === "ArrowRight") onExpandedChange?.(true);
      return;
    }
    const next = clamped + (event.key === "ArrowRight" ? step : -step);
    if (next < RAIL_WIDTH.min) onExpandedChange?.(false);
    else onWidthChange?.(Math.min(RAIL_WIDTH.max, next));
  }

  return (
    <nav
      className="ui-rail"
      aria-label={label}
      data-expanded={expanded ? "" : undefined}
      data-resizing={dragging ? "" : undefined}
      data-inset={inset}
      style={expanded ? { "--ui-rail-expanded": `${clamped}px` } as CSSProperties : undefined}
    >
      {(brand || onExpandedChange) && <div className="ui-rail-head">
      {onExpandedChange && <RailToggle expanded={expanded} onExpandedChange={onExpandedChange} {...(toggleShortcut ? { shortcut: toggleShortcut } : {})} {...(toggleAriaShortcut ? { ariaShortcut: toggleAriaShortcut } : {})} />}
      {brand && (
        <Link className="ui-rail-brand" href={brand.href} aria-label={`${brand.label} home`} title={expanded ? undefined : brand.label}>
          {brand.icon}
          <span>{brand.label}</span>
        </Link>
      )}
      </div>}
      {items.map((item) => (
        <span key={item.href} style={{ display: "contents" }}>
          {item.placement === "gap" && <span className="ui-rail-gap" aria-hidden="true" />}
          <Link
            href={item.href}
            className={cx("ui-rail-item", item.placement === "end" && "ui-rail-end")}
            aria-current={item.current ? "page" : undefined}
            title={expanded ? undefined : item.label}
            data-phone={item.hideOnPhone ? "hidden" : undefined}
            onClick={onSelect ? (event) => { if (onSelect(item.href)) event.preventDefault(); } : undefined}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge ? <span className="ui-badge" aria-label={`${item.badge} waiting`}>{item.badge > 99 ? "99+" : item.badge}</span> : null}
            <KeyHint keys={item.shortcut} />
          </Link>
        </span>
      ))}
      {(onWidthChange || onExpandedChange) && (
        <div
          className="ui-rail-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={0}
          aria-valuemax={RAIL_WIDTH.max}
          aria-valuenow={expanded ? clamped : 0}
          tabIndex={0}
          title="Drag to resize, double-click to expand or collapse"
          onPointerDown={startDrag}
          onDoubleClick={() => onExpandedChange?.(!expanded)}
          onKeyDown={resizeWithKeys}
        />
      )}
    </nav>
  );
}

export function Panel({ title, actions, children, className, bodyClassName, padded = false, as: Tag = "section", ...rest }: {
  readonly title?: ReactNode;
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly bodyClassName?: string;
  /** Pads the body; leave off for lists and tables that run to the panel edge. */
  readonly padded?: boolean;
  readonly as?: "section" | "div" | "article" | "aside";
} & Omit<ComponentPropsWithoutRef<"section">, "title" | "className" | "children">) {
  return (
    <Tag className={cx("ui-panel", className)} {...rest}>
      {(title !== undefined || actions !== undefined) && (
        <div className="ui-panel-head">
          {typeof title === "string" ? <h2 className="ui-label">{title}</h2> : title ?? <span />}
          {actions}
        </div>
      )}
      {padded ? <div className={cx("ui-panel-body", bodyClassName)}>{children}</div> : children}
    </Tag>
  );
}

export type Tone = "chart" | "mark" | "good" | "danger";

export function StatTile({ label, value, sub, size, tone, badge, badgeTone, icon }: {
  /** A small accent icon before the label. */
  readonly icon?: IconName;
  /** Colours the figure with a theme accent, where the theme makes it readable. */
  readonly tone?: Tone;
  /** A short note beside the label, such as a rank: "#3 of 15". */
  readonly badge?: string;
  /** Ranks stand out in the highlight colour; descriptions stay quiet. */
  readonly badgeTone?: "mark" | "quiet";
  readonly label: string;
  readonly value: ReactNode;
  readonly sub?: ReactNode;
  /** Figure size in pixels; tiles in a dense row may want it smaller. */
  readonly size?: number;
}) {
  const labelled = <span className="ui-label">{icon && <Icon name={icon} size={14} aria-hidden="true" />}{label}</span>;
  return (
    <div className="ui-panel ui-tile">
      {badge === undefined ? labelled : (
        <span className="ui-tile-head">
          {labelled}
          <span className="ui-tile-badge" data-tone={badgeTone ?? "mark"}>{badge}</span>
        </span>
      )}
      <span className="ui-figure" data-tone={tone} style={size ? { fontSize: size } : undefined}>{value}</span>
      {sub !== undefined && <span className="ui-sub" title={typeof sub === "string" ? sub : undefined}>{sub}</span>}
    </div>
  );
}

export function TitleRow({ title, meta, actions, level = 1 }: {
  readonly title: ReactNode;
  readonly meta?: ReactNode;
  readonly actions?: ReactNode;
  readonly level?: 1 | 2;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <div className="ui-title-row">
      <Heading className="ui-title">{title}</Heading>
      {meta !== undefined && <span className="ui-sub">{meta}</span>}
      {actions !== undefined && <span>{actions}</span>}
    </div>
  );
}

/** One part of a stacked bar, such as the films in a month's quotes. */
export interface BarSegment {
  /** The series it belongs to, as the legend and the table name it: "Films". */
  readonly label: string;
  readonly value: number;
  /** A mark colour, such as `var(--ui-medium-film)`; never used for text. */
  readonly color: string;
}

export interface Bar {
  readonly label: string;
  readonly value: number;
  readonly highlight?: boolean;
  /** The full name for the hover card, e.g. "August 2026" for the label "Aug". */
  readonly detail?: string;
  /** Stacks the bar from these parts, bottom first; they add up to `value`. */
  readonly segments?: readonly BarSegment[];
}

/** A coloured square that keys a series to its colour. */
export function Dot({ color }: { readonly color: string }) {
  return <i className="ui-dot" style={{ background: color }} aria-hidden="true" />;
}

/** Names each colour in a chart; the colours mark, the names stay in ink. */
export function Legend({ items }: { readonly items: readonly { readonly label: string; readonly color: string }[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="ui-legend">
      {items.map(({ label, color }) => <li key={label}><Dot color={color} />{label}</li>)}
    </ul>
  );
}

/** The series a set of stacked bars uses, in the order they first appear. */
function seriesOf(bars: readonly Bar[]): string[] {
  return [...new Set(bars.flatMap(({ segments }) => segments?.map(({ label }) => label) ?? []))];
}

/** "1 passage", "848 passages". */
function counted(value: number, unit: string | undefined, format: (value: number) => string): string {
  return unit ? `${format(value)} ${unit}${value === 1 ? "" : "s"}` : format(value);
}

/**
 * A column chart with its numbers in the markup: each bar is labelled, and a
 * hidden table carries the same figures for screen readers.
 */
export function Bars({ bars, title, height = 120, gap = 4, showValues = true, format = (value) => value.toLocaleString(), unit, share = false, average = false }: {
  readonly bars: readonly Bar[];
  /** Draws the average of the bars as a dashed line; name it beside the chart, where no bar's figure can sit under it. */
  readonly average?: boolean;
  /** What each value counts, singular, for the hover card: "passage". */
  readonly unit?: string;
  /** Adds each bar's share of the total to the hover card. */
  readonly share?: boolean;
  /** Names the chart for assistive technology. */
  readonly title: string;
  readonly height?: number;
  readonly gap?: number;
  readonly showValues?: boolean;
  readonly format?: (value: number) => string;
}) {
  const max = Math.max(1, ...bars.map(({ value }) => value));
  const total = bars.reduce((sum, { value }) => sum + value, 0);
  const series = seriesOf(bars);
  const { handlers, tip } = useChartTip();
  const parts = (bar: Bar) => bar.segments?.filter(({ value }) => value > 0).map(({ label, value }) => `${label} ${format(value)}`).join(", ");
  const mean = bars.length > 0 ? total / bars.length : 0;
  return (
    <figure className="ui-bars" style={{ "--ui-bars-height": `${height}px`, "--ui-bars-gap": `${gap}px` } as CSSProperties}>
      <div className="ui-bars-plot" data-values={showValues ? "" : undefined} aria-hidden="true" {...handlers}>
        {average && mean > 0 && <span className="ui-bars-average" style={{ bottom: `${(mean / max) * 100}%` }} />}
        {bars.map((bar, index) => (
          <div
            key={`${index}:${bar.label}`}
            className="ui-bars-col"
            data-highlight={bar.highlight ? "" : undefined}
            data-tip-title={bar.detail ?? bar.label}
            data-tip-value={`${counted(bar.value, unit, format)}${share && total > 0 ? ` · ${Math.round((bar.value / total) * 100)}%` : ""}${parts(bar) ? ` · ${parts(bar)}` : ""}`}
          >
            {showValues && bar.value > 0 && <b>{format(bar.value)}</b>}
            {bar.segments ? (
              <i data-stack="" style={{ height: `${(bar.value / max) * 100}%` }}>
                {bar.segments.filter(({ value }) => value > 0).map((segment) => <span key={segment.label} style={{ flexGrow: segment.value, background: segment.color }} />)}
              </i>
            ) : <i style={{ height: `${(bar.value / max) * 100}%` }} />}
          </div>
        ))}
      </div>
      <div className="ui-bars-axis" aria-hidden="true">
        {bars.map((bar, index) => <span key={`${index}:${bar.label}`}>{bar.label}</span>)}
      </div>
      {tip}
      <BarsTable title={title} bars={bars} series={series} format={format} />
    </figure>
  );
}

/** The figures of a bar or area chart as a table, for screen readers. */
function BarsTable({ title, bars, series, format }: { readonly title: string; readonly bars: readonly Bar[]; readonly series: readonly string[]; readonly format: (value: number) => string }) {
  return (
    <table className="ui-visually-hidden">
      <caption>{title}</caption>
      {series.length > 0 && (
        <thead><tr><td />{series.map((name) => <th key={name} scope="col">{name}</th>)}<th scope="col">Total</th></tr></thead>
      )}
      <tbody>
        {bars.map((bar, index) => (
          <tr key={`${index}:${bar.label}`}>
            <th scope="row">{bar.detail ?? bar.label}</th>
            {series.map((name) => <td key={name}>{format(bar.segments?.find(({ label }) => label === name)?.value ?? 0)}</td>)}
            <td>{format(bar.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A smooth line through points, curving only between them so it never overshoots. */
function smoothPath(points: readonly (readonly [number, number])[]): string {
  return points.reduce((path, [x, y], index) => {
    if (index === 0) return `M${x},${y}`;
    const [px, py] = points[index - 1]!;
    const mid = (px + x) / 2;
    return `${path} C${mid},${py} ${mid},${y} ${x},${y}`;
  }, "");
}

/**
 * The same figures as `Bars`, drawn as an area over the period: one filled
 * line, or one band per series stacked bottom first. The peak is named; every
 * point shows its figures on hover, and a hidden table carries them all.
 */
export function AreaChart({ bars, title, height = 130, format = (value) => value.toLocaleString(), unit, average = false }: {
  readonly bars: readonly Bar[];
  /** Draws the average of the points as a dashed line; name it beside the chart. */
  readonly average?: boolean;
  readonly title: string;
  readonly height?: number;
  readonly format?: (value: number) => string;
  /** What each value counts, singular, for the hover card. */
  readonly unit?: string;
}) {
  // React's IDs carry colons, which a url() reference would have to escape.
  const gradient = `ui-area-${useId().replace(/[^\w-]/gu, "")}`;
  const { handlers, tip } = useChartTip();
  const series = seriesOf(bars);
  const max = Math.max(1, ...bars.map(({ value }) => value));
  const peak = bars.findIndex(({ value }) => value === max);
  // A 1000-wide drawing stretched to the plot; each point sits over its label's middle.
  const x = (index: number) => ((index + 0.5) / Math.max(1, bars.length)) * 1000;
  const y = (value: number) => height - (value / max) * height;
  const line = (values: readonly number[]) => smoothPath(values.map((value, index) => [x(index), y(value)] as const));
  const area = (top: readonly number[], bottom: readonly number[]) =>
    `${line(top)} L${x(bottom.length - 1)},${y(bottom.at(-1) ?? 0)} ${smoothPath(bottom.map((value, index) => [x(index), y(value)] as const).reverse()).replace(/^M/u, "L")} Z`;
  // Running totals per series, bottom first, so each band sits on the one below.
  const colours = new Map(bars.flatMap(({ segments }) => segments?.map(({ label, color }) => [label, color] as const) ?? []));
  const layers = series.map((_, layer) => bars.map((bar) => series.slice(0, layer + 1).reduce((sum, name) => sum + (bar.segments?.find(({ label }) => label === name)?.value ?? 0), 0)));
  const zero = bars.map(() => 0);
  const parts = (bar: Bar) => bar.segments?.filter(({ value }) => value > 0).map(({ label, value }) => `${label} ${format(value)}`).join(", ");
  const mean = bars.length > 0 ? bars.reduce((sum, { value }) => sum + value, 0) / bars.length : 0;
  return (
    <figure className="ui-area" data-stacked={series.length > 0 ? "" : undefined} style={{ "--ui-bars-height": `${height}px` } as CSSProperties}>
      <div className="ui-area-plot" aria-hidden="true" {...handlers}>
        <svg viewBox={`0 0 1000 ${height}`} preserveAspectRatio="none">
          {series.length === 0 ? (
            <>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" style={{ stopColor: "var(--ui-chart)", stopOpacity: 0.4 }} />
                  <stop offset="1" style={{ stopColor: "var(--ui-chart)", stopOpacity: 0 }} />
                </linearGradient>
              </defs>
              <path d={area(bars.map(({ value }) => value), zero)} fill={`url(#${gradient})`} />
              <path d={line(bars.map(({ value }) => value))} className="ui-area-line" style={{ stroke: "var(--ui-chart)" }} />
            </>
          ) : (
            <>
              {layers.map((top, layer) => <path key={series[layer]} d={area(top, layers[layer - 1] ?? zero)} style={{ fill: colours.get(series[layer]!) }} fillOpacity={0.3} />)}
              {/* Lines top band first, so where a thin band lies on another, the larger one's edge shows. */}
              {layers.map((top, layer) => ({ top, layer })).reverse().map(({ top, layer }) => <path key={series[layer]} d={line(top)} className="ui-area-line" style={{ stroke: colours.get(series[layer]!) }} />)}
            </>
          )}
        </svg>
        {average && mean > 0 && <span className="ui-bars-average" style={{ bottom: `${(mean / max) * 100}%` }} />}
        <div className="ui-area-points">
          {bars.map((bar, index) => (
            <span
              key={`${index}:${bar.label}`}
              data-peak={index === peak && bar.value > 0 ? "" : undefined}
              data-tip-title={bar.detail ?? bar.label}
              data-tip-value={`${counted(bar.value, unit, format)}${parts(bar) ? ` · ${parts(bar)}` : ""}`}
            >
              {index === peak && bar.value > 0 && <b style={{ bottom: `${(bar.value / max) * 100}%` }}>{format(bar.value)}</b>}
              <i style={{ bottom: `${(bar.value / max) * 100}%` }} />
            </span>
          ))}
        </div>
      </div>
      <div className="ui-bars-axis" aria-hidden="true">
        {bars.map((bar, index) => <span key={`${index}:${bar.label}`}>{bar.label}</span>)}
      </div>
      {tip}
      <BarsTable title={title} bars={bars} series={series} format={format} />
    </figure>
  );
}

export function Meter({ value, max, label, tone, color, parts }: {
  readonly value: number;
  readonly max: number;
  readonly label?: string;
  readonly tone?: "mark" | "good";
  /** A mark colour of its own, such as a medium's. */
  readonly color?: string;
  /** Splits the fill into parts, in order, that add up to `value`: quotes, then reflections. */
  readonly parts?: readonly { readonly value: number; readonly color: string }[];
}) {
  const share = (part: number) => max > 0 ? Math.min(1, Math.max(0, part / max)) : 0;
  return (
    <div className="ui-meter" data-tone={tone} data-parts={parts ? "" : undefined} role={label ? "meter" : undefined} aria-label={label} aria-valuenow={label ? value : undefined} aria-valuemin={label ? 0 : undefined} aria-valuemax={label ? max : undefined} aria-hidden={label ? undefined : true}>
      {parts
        ? parts.filter((part) => part.value > 0).map((part, index) => <span key={index} style={{ width: `${share(part.value) * 100}%`, background: part.color }} />)
        : <span style={{ width: `${share(value) * 100}%`, ...(color ? { background: color } : {}) }} />}
    </div>
  );
}

export interface RankedEntry {
  readonly key: string;
  readonly label: ReactNode;
  readonly value: number;
  readonly href?: string;
  /** Shown beside the whole row, such as a small cover. All of a list's entries have one, or none do; not with `numbered`. */
  readonly lead?: ReactNode;
  /** The colour of a dot before the name, such as the entry's medium in a list that mixes them. */
  readonly dot?: string;
  /** A quieter line under the name: who made it, in what role. */
  readonly sub?: ReactNode;
  /** The figure as shown, when it says more than the value: "12 · 3". */
  readonly shown?: ReactNode;
  /** The meter's colour, such as the entry's medium. */
  readonly color?: string;
  /** Splits the meter, such as quotes then reflections; they add up to `value`. */
  readonly parts?: readonly { readonly value: number; readonly color: string }[];
}

/** A short leaderboard: name, figure, and a meter scaled to the leader. */
export function Ranked({ entries, format = (value) => value.toLocaleString(), numbered = false }: {
  readonly entries: readonly RankedEntry[];
  readonly format?: (value: number) => string;
  /** Shows each place, with the top three picked out. */
  readonly numbered?: boolean;
}) {
  const max = Math.max(1, ...entries.map(({ value }) => value));
  const leads = entries.some(({ lead }) => lead !== undefined);
  return (
    <ol className="ui-rank" data-numbered={numbered ? "" : undefined} data-lead={leads ? "" : undefined}>
      {entries.map((entry, index) => (
        <li key={entry.key} className="ui-rank-row">
          {numbered && <span className="ui-rank-place" data-top={index < 3 ? "" : undefined} aria-hidden="true">{index + 1}</span>}
          {entry.lead !== undefined && <span className="ui-rank-lead">{entry.lead}</span>}
          <span className="ui-rank-label">
            {entry.dot && <Dot color={entry.dot} />}
            {entry.href ? <a href={entry.href} {...externalLinkProps(entry.href)}>{entry.label}</a> : entry.label}
            {entry.sub !== undefined && <small className="ui-sub">{entry.sub}</small>}
          </span>
          <span className="ui-number">{entry.shown ?? format(entry.value)}</span>
          <Meter value={entry.value} max={max} {...(entry.color ? { color: entry.color } : {})} {...(entry.parts ? { parts: entry.parts } : {})} />
        </li>
      ))}
    </ol>
  );
}

export function Facet({ label, count, pressed, onSelect }: {
  readonly label: ReactNode;
  readonly count?: number;
  readonly pressed: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <button type="button" className="ui-facet" aria-pressed={pressed} onClick={onSelect}>
      <span>{label}</span>
      <span>{count === undefined ? "" : count.toLocaleString()}</span>
    </button>
  );
}

export function KeyValue({ label, hint, children, labelFor }: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly children?: ReactNode;
  /** The id of the control this row describes. */
  readonly labelFor?: string;
}) {
  return (
    <div className="ui-kv">
      <div>
        {labelFor ? <label htmlFor={labelFor}>{label}</label> : <span>{label}</span>}
        {hint !== undefined && <span className="ui-sub">{hint}</span>}
      </div>
      <div>{children}</div>
    </div>
  );
}

export function Chip({ tone, plain, children }: {
  readonly tone?: "accent" | "mark" | "danger";
  readonly plain?: boolean;
  readonly children: ReactNode;
}) {
  return <span className="ui-chip" data-tone={tone} data-plain={plain ? "" : undefined}>{children}</span>;
}

export function Status({ tone, label, detail, href }: {
  readonly tone?: "good" | "busy" | "bad";
  readonly label: string;
  readonly detail?: string;
  readonly href?: string;
}) {
  const content = <span>{label}</span>;
  return href
    ? <a className="ui-status" data-tone={tone} role="status" href={href} {...externalLinkProps(href)} title={detail} aria-label={detail ? `${label}. ${detail}` : label}>{content}</a>
    : <span className="ui-status" data-tone={tone} role="status" title={detail}>{content}</span>;
}

export interface HeatmapDay {
  /** A local calendar day, `YYYY-MM-DD`. */
  readonly day: string;
  readonly value: number;
  /** More about the day for its hover card: "mostly films". */
  readonly detail?: string;
}

function parseDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, (month ?? 1) - 1, date ?? 1);
}

function formatDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * A calendar of activity: one column per week (Monday first), one square per
 * day, shaded in five steps relative to the busiest day. Covers the span from
 * the first to the last day given, at most `maxWeeks` ending at the last.
 */
/**
 * A heatmap as wide as its panel: as many weeks as fit at the given square
 * size, ending at the latest day, so a short history sits at the right of a
 * full calendar rather than in a corner of an empty box.
 */
export function FillHeatmap({ cell = 16, weeks: fixedWeeks, ...props }: Omit<Parameters<typeof Heatmap>[0], "maxWeeks" | "fullSpan" | "cell"> & {
  readonly cell?: number;
  /** Show exactly this many weeks and size the squares to fill the width instead. */
  readonly weeks?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [weeks, setWeeks] = useState(fixedWeeks ?? 17);
  const [size, setSize] = useState(cell);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      // 34px of weekday labels, then one column (square plus 3px gap) per week.
      const room = element.clientWidth - 34 + 3;
      if (fixedWeeks) {
        setSize(Math.max(8, Math.min(28, room / fixedWeeks - 3)));
        return;
      }
      setWeeks(Math.max(4, Math.min(53, Math.floor(room / (cell + 3)))));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [cell, fixedWeeks]);
  return <div ref={box} className="ui-heatmap-fill"><Heatmap {...props} cell={fixedWeeks ? size : cell} maxWeeks={fixedWeeks ?? weeks} fullSpan /></div>;
}

export function Heatmap({ days, title, unit = "passage", units, maxWeeks = 53, through, fullSpan = false, cell }: {
  readonly days: readonly HeatmapDay[];
  readonly title: string;
  readonly unit?: string;
  /** The plural, where adding "s" to `unit` would be wrong: "quotes and reflections". */
  readonly units?: string;
  readonly maxWeeks?: number;
  /** End the calendar on this day (`YYYY-MM-DD`) instead of the last day with activity, e.g. today. */
  readonly through?: string;
  /** Always show `maxWeeks` weeks, not just the span that has activity. */
  readonly fullSpan?: boolean;
  /** Square size in pixels. */
  readonly cell?: number;
}) {
  if (days.length === 0) return <p className="ui-sub">Nothing to show yet.</p>;
  const values = new Map(days.map(({ day, value }) => [day, value]));
  const details = new Map(days.flatMap(({ day, detail }) => (detail ? [[day, detail] as const] : [])));
  const sorted = [...values.keys()].sort();
  const last = parseDay(through && through > sorted.at(-1)! ? through : sorted.at(-1)!);
  const end = new Date(last);
  end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));
  let start = parseDay(sorted[0]!);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const earliest = new Date(end);
  earliest.setDate(earliest.getDate() - maxWeeks * 7 + 1);
  if (start < earliest || fullSpan) start = earliest;
  const max = Math.max(1, ...days.map(({ value }) => value));
  const weeks: { readonly days: { readonly key: string; readonly value: number; readonly inRange: boolean; readonly date: Date }[] }[] = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    const week = [];
    for (let index = 0; index < 7; index += 1) {
      const key = formatDay(cursor);
      week.push({ key, value: values.get(key) ?? 0, inRange: cursor <= last, date: new Date(cursor) });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push({ days: week });
  }
  const level = (value: number) => value === 0 ? 0 : Math.min(4, Math.ceil((value / max) * 4));
  const plural = (count: number) => `${count.toLocaleString()} ${count === 1 ? unit : units ?? `${unit}s`}`;
  const describe = (day: string, value: number) => (details.has(day) && value > 0 ? `${plural(value)} · ${details.get(day)}` : plural(value));
  return <HeatmapBody weeks={weeks} title={title} cell={cell} days={days} plural={plural} describe={describe} level={level} />;
}

function HeatmapBody({ weeks, title, cell, days, plural, describe, level }: {
  readonly weeks: readonly { readonly days: readonly { readonly key: string; readonly value: number; readonly inRange: boolean; readonly date: Date }[] }[];
  readonly title: string;
  readonly cell: number | undefined;
  readonly days: readonly HeatmapDay[];
  readonly plural: (count: number) => string;
  readonly describe: (day: string, count: number) => string;
  readonly level: (value: number) => number;
}) {
  const { handlers, tip } = useChartTip();
  return (
    <figure className="ui-heatmap" aria-label={title} style={cell ? { "--ui-heat-cell": `${cell}px` } as CSSProperties : undefined}>
      <div className="ui-heatmap-months" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${weeks.length}, var(--ui-heat-cell))` }}>
        {weeks.map((week, index) => {
          const monthStart = week.days.find(({ date }) => date.getDate() === 1)?.date;
          // The first column names its month only when the next month is not about to crowd it.
          const nextStart = weeks.slice(1, 3).some((later) => later.days.some(({ date }) => date.getDate() === 1));
          const label = monthStart ?? (index === 0 && !nextStart ? week.days[0]!.date : undefined);
          return <span key={week.days[0]!.key}>{label ? label.toLocaleDateString(undefined, { month: "short" }) : ""}</span>;
        })}
      </div>
      <div className="ui-heatmap-body">
        <div className="ui-heatmap-weekdays" aria-hidden="true">
          {["Mon", "", "Wed", "", "Fri", "", "Sun"].map((label, index) => <span key={index}>{label}</span>)}
        </div>
        <div {...handlers} className="ui-heatmap-grid" role="img" aria-label={`${title}: ${plural(days.reduce((sum, { value }) => sum + value, 0))} over ${days.filter(({ value }) => value > 0).length} days`} style={{ gridTemplateColumns: `repeat(${weeks.length}, var(--ui-heat-cell))` }}>
          {weeks.map((week) => (
            <div key={week.days[0]!.key} className="ui-heatmap-week">
              {week.days.map((day) => (
                <i
                  key={day.key}
                  data-level={day.inRange ? level(day.value) : undefined}
                  data-tip-title={day.inRange ? day.date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : undefined}
                  data-tip-value={day.inRange ? describe(day.key, day.value) : undefined}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      {tip}
      <div className="ui-heatmap-legend" aria-hidden="true">
        <span>Less</span>{[0, 1, 2, 3, 4].map((step) => <i key={step} data-level={step} />)}<span>More</span>
      </div>
    </figure>
  );
}

export { colourBlindDistance, colourDistance, contrastRatio, MEDIUM_COLOUR_BLIND_DISTANCE, MEDIUM_DISTANCE, MEDIUM_TONES, mediumTones, toneProperties, type MediumTone, type ToneInputs } from "./tones";
export { Icon, type IconName } from "./icons";
export { onScrollbarLane, revealScrollbarsOnHover, SCROLLBAR_HOVER_ATTRIBUTE } from "./scrollbars";

export { Select, SelectItem, Menu, MenuItem, MenuSeparator, MenuSub, ContextMenu } from "./controls";
export type { SelectProps } from "./controls";
export { ComboBox, DatePicker } from "./pickers";
export { PickerPopover, MultiSelect } from "./pickers";
export type { MultiSelectProps } from "./pickers";
export { SlideMarker } from "./slide-marker";
