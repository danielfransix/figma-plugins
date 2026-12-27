import type { SVGProps } from "react";
import { KIT_ICONS } from "../../icons.js";

// Prefer the FigUI3 kit for shared UI actions. The remaining purposes have no
// matching kit asset and use Phosphor. No icon fonts or network requests.
import {
  AsteriskIcon as PhosphorAsteriskIcon,
  BrainIcon as PhosphorBrainIcon,
  ChatCircleIcon as PhosphorMessageSquareIcon,
  ChecksIcon as PhosphorCheckCheckIcon,
  ClockIcon as PhosphorClockIcon,
  CodeIcon as PhosphorCodeXmlIcon,
  ArrowCounterClockwiseIcon as PhosphorResetIcon,
  ArrowLeftIcon as PhosphorArrowLeftIcon,
  ArrowElbowDownLeftIcon as PhosphorCornerDownLeftIcon,
  ArrowElbowDownRightIcon as PhosphorCornerDownRightIcon,
  FileIcon as PhosphorFileIcon,
  ImageIcon as PhosphorImageIcon,
  InfoIcon as PhosphorInfoIcon,
  PaperclipIcon as PhosphorPaperclipIcon,
  QueueIcon as PhosphorQueueIcon,
  SelectionIcon as PhosphorBoxSelectIcon,
  SelectionPlusIcon as PhosphorSelectionPlusIcon,
  SmileyIcon as PhosphorSmilePlusIcon,
  SparkleIcon as PhosphorSparkleIcon,
  SquareIcon as PhosphorSquareIcon,
  QuotesIcon as PhosphorQuotesIcon,
  type Icon,
  type IconProps,
} from "@phosphor-icons/react";

// Compact icons need enough weight beside medium/semibold UI text. Keep an
// explicit weight override for larger illustrations and filled state symbols.
function compactIcon(Component: Icon) {
  return function CompactIcon({ weight = "bold", ...props }: IconProps) {
    return <Component weight={weight} {...props} />;
  };
}

export const AsteriskIcon = compactIcon(PhosphorAsteriskIcon);
export const BrainIcon = compactIcon(PhosphorBrainIcon);
export const MessageSquareIcon = compactIcon(PhosphorMessageSquareIcon);
export const CheckCheckIcon = compactIcon(PhosphorCheckCheckIcon);
export const ClockIcon = compactIcon(PhosphorClockIcon);
export const CodeXmlIcon = compactIcon(PhosphorCodeXmlIcon);
export const ResetIcon = compactIcon(PhosphorResetIcon);
export const ArrowLeftIcon = compactIcon(PhosphorArrowLeftIcon);
export const CornerDownLeftIcon = compactIcon(PhosphorCornerDownLeftIcon);
export const CornerDownRightIcon = compactIcon(PhosphorCornerDownRightIcon);
export const FileIcon = compactIcon(PhosphorFileIcon);
export const ImageIcon = compactIcon(PhosphorImageIcon);
export const InfoIcon = compactIcon(PhosphorInfoIcon);
export const PaperclipIcon = compactIcon(PhosphorPaperclipIcon);
export const QueueIcon = compactIcon(PhosphorQueueIcon);
export const BoxSelectIcon = compactIcon(PhosphorBoxSelectIcon);
export const SelectionPlusIcon = compactIcon(PhosphorSelectionPlusIcon);
export const SmilePlusIcon = compactIcon(PhosphorSmilePlusIcon);
export const SparkleIcon = compactIcon(PhosphorSparkleIcon);
export const SquareIcon = compactIcon(PhosphorSquareIcon);
export const QuotesIcon = compactIcon(PhosphorQuotesIcon);

/** These SVG strings come only from the pinned, vendored kit. Normalize its
 * mask-oriented colors so inline SVGs inherit the current theme color. */
function kitIcon(name: string, rotation = 0) {
  const svg = decodeURIComponent(KIT_ICONS[name].split(",").slice(1).join(","));
  const viewBox = svg.match(/viewBox=['"]([^'"]+)['"]/)?.[1] ?? "0 0 16 16";
  const content = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")
    .replace(/\b(fill|stroke)=['"](?!none['"])[^'"]+['"]/g, '$1="currentColor"')
    .replace(/\s(?:fill|stroke)-opacity=['"][^'"]+['"]/g, "");
  const [x, y, width, height] = viewBox.split(" ").map(Number);
  const markup = rotation
    ? `<g transform="rotate(${rotation} ${x + width / 2} ${y + height / 2})">${content}</g>`
    : content;
  return function KitIcon(props: SVGProps<SVGSVGElement>) {
    return <svg
      width={16} height={16} viewBox={viewBox} fill="none"
      aria-hidden={props["aria-label"] || props.role ? undefined : true}
      focusable="false" {...props} dangerouslySetInnerHTML={{ __html: markup }}
    />;
  };
}

export const PlusIcon = kitIcon("add");
export const SettingsIcon = kitIcon("settings");
export const CheckIcon = kitIcon("checkmark");
export const XIcon = kitIcon("close");
export const CopyIcon = kitIcon("copy");
export const SearchIcon = kitIcon("search");
export const EllipsisIcon = kitIcon("more");
export const Loader2Icon = kitIcon("spinner");
export const AlertCircleIcon = kitIcon("warning");
export const CircleAlertIcon = AlertCircleIcon;
export const ArrowUpIcon = kitIcon("send");
export const ArrowDownIcon = kitIcon("send", 180);
export const ChevronDownIcon = kitIcon("chevron");
export const ChevronUpIcon = kitIcon("chevron", 180);
export const ChevronLeftIcon = kitIcon("chevron", 90);
export const ChevronRightIcon = kitIcon("chevron", -90);
export const ChevronsUpDownIcon = kitIcon("steppers");

export const TrashIcon = kitIcon("trash");
export const EditIcon = kitIcon("edit");
