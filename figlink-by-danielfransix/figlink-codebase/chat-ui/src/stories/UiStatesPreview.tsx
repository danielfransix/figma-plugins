import { useId, useState, type ReactNode } from "react";
import { Input } from "@ds/ui/input";
import { Textarea } from "@ds/ui/textarea";
import { Button } from "@ds/ui/button";
import { Label } from "@ds/ui/label";
import { Checkbox } from "@ds/ui/checkbox";
import { Switch } from "@ds/ui/switch";
import { Radio, RadioGroup } from "@ds/ui/radio-group";
import { Toggle } from "@ds/ui/toggle";
import { Segmented } from "../components/setup/SetupPanel.tsx";
import { Tabs, TabsList, TabsTab, TabsPanel } from "@ds/ui/tabs";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "@ds/ui/select";
import { Popover, PopoverTrigger, PopoverPopup, PopoverTitle, PopoverDescription } from "@ds/ui/popover";
import { Dialog, DialogTrigger, DialogPopup, DialogTitle, DialogDescription, DialogHeader } from "@ds/ui/dialog";
import { Menu, MenuTrigger, MenuPopup, MenuItem, MenuSeparator } from "@ds/ui/menu";
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipPopup } from "@ds/ui/tooltip";
import { Collapsible, CollapsibleTrigger, CollapsiblePanel } from "@ds/ui/collapsible";
import { Toolbar, ToolbarButton, ToolbarGroup } from "@ds/ui/toolbar";
import { Badge } from "@ds/ui/badge";
import { Avatar, AvatarFallback } from "@ds/ui/avatar";
import { Card, CardPanel } from "@ds/ui/card";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@ds/ui/empty";
import { Separator } from "@ds/ui/separator";
import { Skeleton } from "@ds/ui/skeleton";
import { Spinner } from "@ds/ui/spinner";
import { ScrollArea } from "@ds/ui/scroll-area";
import { SettingsIcon } from "@ds/ui/icons";

export type UiStateCategory = "all" | "fields" | "actions" | "selection" | "overlays" | "display";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="flex min-w-0 flex-col gap-[var(--ds-gap-group)]"><h2 className="ds-title">{title}</h2>{children}</section>;
}

function Fields() {
  const prefix = useId();
  const options = [{ value: "claude", label: "Claude Code" }, { value: "codex", label: "Codex" }, { value: "unavailable", label: "Unavailable model" }];
  return <Group title="Fields">
    <div className="ds-field"><Label htmlFor={`${prefix}-text`}>Workspace folder</Label><Input id={`${prefix}-text`} defaultValue="C:/Projects/design-system" /></div>
    <div className="ds-field"><Label htmlFor={`${prefix}-invalid`}>Invalid token</Label><Input id={`${prefix}-invalid`} aria-invalid="true" aria-describedby={`${prefix}-error`} defaultValue="expired-token" /><p id={`${prefix}-error`} className="ds-error">Copy the current token from the running host.</p></div>
    <div className="ds-field"><Label htmlFor={`${prefix}-disabled`}>Unavailable field</Label><Input id={`${prefix}-disabled`} disabled defaultValue="Waiting for a connection" /></div>
    <div className="ds-field"><Label htmlFor={`${prefix}-native`}>Native input path</Label><Input id={`${prefix}-native`} nativeInput placeholder="Type here" /></div>
    <div className="ds-field"><Label htmlFor={`${prefix}-text-area`}>Instructions</Label><Textarea id={`${prefix}-text-area`} placeholder="Describe the change…" /></div>
    <div className="ds-field"><Label htmlFor={`${prefix}-text-area-invalid`}>Invalid instructions</Label><Textarea id={`${prefix}-text-area-invalid`} aria-invalid="true" aria-describedby={`${prefix}-text-area-error`} defaultValue="Example content" /><p id={`${prefix}-text-area-error`} className="ds-error">Include a description of the requested change.</p></div>
    <div className="ds-field"><Label htmlFor={`${prefix}-text-area-disabled`}>Disabled instructions</Label><Textarea id={`${prefix}-text-area-disabled`} disabled defaultValue="This field is unavailable." /></div>
    <div className="ds-field"><Label id={`${prefix}-model-label`}>Model selection</Label><Select items={options} defaultValue="claude"><SelectTrigger aria-labelledby={`${prefix}-model-label`}><SelectValue /></SelectTrigger><SelectPopup>{options.map(option => <SelectItem key={option.value} value={option.value} disabled={option.value === "unavailable"}>{option.label}</SelectItem>)}</SelectPopup></Select></div>
    <Select items={options} defaultValue="claude" disabled><SelectTrigger aria-label="Disabled model selection"><SelectValue /></SelectTrigger><SelectPopup>{options.map(option => <SelectItem key={option.value} value={option.value} disabled={option.value === "unavailable"}>{option.label}</SelectItem>)}</SelectPopup></Select>
    <Select items={options} defaultValue="codex"><SelectTrigger aria-label="Invalid model selection" aria-invalid="true"><SelectValue /></SelectTrigger><SelectPopup>{options.map(option => <SelectItem key={option.value} value={option.value} disabled={option.value === "unavailable"}>{option.label}</SelectItem>)}</SelectPopup></Select>
  </Group>;
}

function Actions() {
  return <Group title="Actions">
    <div className="flex flex-wrap gap-2"><Button>Primary</Button><Button variant="outline">Secondary</Button><Button variant="ghost">Ghost</Button><Button variant="link">Text action</Button><Button variant="destructive">Danger</Button><Button variant="destructive-outline">Danger muted</Button></div>
    <div className="flex flex-wrap gap-2"><Button disabled>Disabled</Button><Button loading>Working</Button><Button variant="outline" loading>Working</Button><Button size="icon" variant="ghost" aria-label="Settings"><SettingsIcon /></Button></div>
    <div className="flex flex-wrap gap-2"><Toggle aria-label="Pin session" defaultPressed>Pin session</Toggle><Toggle aria-label="Disabled pin session" disabled>Pin unavailable</Toggle><Badge render={<button type="button" />} variant="outline">Interactive badge</Badge><Badge render={<button type="button" disabled />} variant="outline">Disabled badge</Badge></div>
    <Toolbar aria-label="Example actions"><ToolbarGroup><ToolbarButton render={<Button variant="ghost" />}>Copy</ToolbarButton><ToolbarButton render={<Button variant="ghost" />}>Edit</ToolbarButton><ToolbarButton disabled render={<Button variant="ghost" />}>Unavailable</ToolbarButton></ToolbarGroup></Toolbar>
  </Group>;
}

function Selection() {
  const prefix = useId();
  const [agent, setAgent] = useState<"claude" | "codex">("claude");
  return <Group title="Selection">
    <Segmented label="Agent state specimen" value={agent} onChange={setAgent} options={[{ value: "claude", label: "Claude Code" }, { value: "codex", label: "Codex" }]} />
    <Tabs defaultValue="status"><TabsList aria-label="Example tabs"><TabsTab value="status">Status</TabsTab><TabsTab value="chat">Chat</TabsTab><TabsTab value="unavailable" disabled>Unavailable</TabsTab></TabsList><TabsPanel value="status">Status content</TabsPanel><TabsPanel value="chat">Chat content</TabsPanel></Tabs>
    <div className="flex flex-col gap-2">
      <Label className="flex items-center gap-2"><Checkbox defaultChecked />Checked checkbox</Label>
      <Label className="flex items-center gap-2"><Checkbox />Unchecked checkbox</Label>
      <Label className="flex items-center gap-2"><Checkbox indeterminate />Mixed checkbox</Label>
      <Label className="flex items-center gap-2"><Checkbox disabled defaultChecked />Disabled checkbox</Label>
      <Label className="flex items-center gap-2"><Checkbox aria-invalid="true" />Invalid checkbox</Label>
      <Label className="flex items-center gap-2"><Switch defaultChecked />Enabled switch</Label>
      <Label className="flex items-center gap-2"><Switch />Off switch</Label>
      <Label className="flex items-center gap-2"><Switch disabled />Unavailable switch</Label>
    </div>
    <RadioGroup aria-label="Connection mode" defaultValue="local"><Label htmlFor={`${prefix}-local`} className="flex items-center gap-2"><Radio id={`${prefix}-local`} value="local" />Local</Label><Label htmlFor={`${prefix}-remote`} className="flex items-center gap-2"><Radio id={`${prefix}-remote`} value="remote" />Remote</Label><Label htmlFor={`${prefix}-unavailable`} className="flex items-center gap-2"><Radio id={`${prefix}-unavailable`} value="unavailable" disabled />Unavailable</Label><Label htmlFor={`${prefix}-invalid`} className="flex items-center gap-2"><Radio id={`${prefix}-invalid`} value="invalid" aria-invalid="true" />Invalid choice</Label></RadioGroup>
  </Group>;
}

function Overlays() {
  return <Group title="Overlays">
    <div className="flex flex-wrap gap-2">
      <Popover><PopoverTrigger render={<Button variant="outline" />}>Open popover</PopoverTrigger><PopoverPopup><div className="flex flex-col gap-3"><PopoverTitle>Session options</PopoverTitle><PopoverDescription>This is local example content.</PopoverDescription><Input aria-label="Popover example field" placeholder="Session name" /><Button>Save locally</Button></div></PopoverPopup></Popover>
      <Dialog><DialogTrigger render={<Button variant="outline" />}>Open dialog</DialogTrigger><DialogPopup bottomStickOnMobile={false}><DialogHeader><DialogTitle>Example dialog</DialogTitle><DialogDescription>Inspect its focus boundary and close button. No product action runs.</DialogDescription></DialogHeader></DialogPopup></Dialog>
      <Menu><MenuTrigger render={<Button variant="outline" />}>Open menu</MenuTrigger><MenuPopup><MenuItem>New session</MenuItem><MenuItem disabled>Unavailable action</MenuItem><MenuSeparator /><MenuItem variant="destructive">Remove example</MenuItem></MenuPopup></Menu>
      <TooltipProvider><Tooltip><TooltipTrigger render={<Button variant="outline" />}>Hover or focus for help</TooltipTrigger><TooltipPopup>Local keyboard and pointer tooltip</TooltipPopup></Tooltip></TooltipProvider>
    </div>
    <Collapsible><CollapsibleTrigger render={<Button variant="ghost" />}>Expand details</CollapsibleTrigger><CollapsiblePanel><p className="ds-hint">Collapsible content. Inspect the trigger while open and closed.</p></CollapsiblePanel></Collapsible>
  </Group>;
}

function Display() {
  return <Group title="Display">
    <div className="flex flex-wrap items-center gap-2"><Badge>Default</Badge><Badge variant="secondary">Secondary</Badge><Badge variant="info">Information</Badge><Badge variant="success">Success</Badge><Badge variant="warning">Warning</Badge><Badge variant="error">Error</Badge><Badge variant="destructive">Destructive</Badge><Badge variant="outline">Neutral</Badge></div>
    <div className="flex items-center gap-2"><Avatar aria-label="Agent avatar fallback"><AvatarFallback>AI</AvatarFallback></Avatar><Spinner aria-label="Loading" /><Skeleton className="h-4 w-32" /></div>
    <Separator />
    <Card><CardPanel>Borderless group with shared surface, inset and spacing.</CardPanel></Card>
    <Empty><EmptyHeader><EmptyTitle>No messages yet</EmptyTitle><EmptyDescription>Use the conversation stories to inspect a real message list and composer.</EmptyDescription></EmptyHeader></Empty>
    <ScrollArea className="h-24"><div className="flex flex-col gap-2">{Array.from({ length: 8 }, (_, index) => <p key={index} className="m-0">Scrollable log entry {index + 1}</p>)}</div></ScrollArea>
  </Group>;
}

/** Source catalog only. Never mounts App, connects a host, or forces focus styles. */
export function UiStatesPreview({ category = "all" }: { category?: UiStateCategory }) {
  const show = (name: UiStateCategory) => category === "all" || category === name;
  return <div id="figlink-chat-root" className="ds-surface p-[var(--ds-inset)]"><div className="flex min-w-0 flex-col gap-[var(--ds-gap-section)]">
    {show("fields") ? <Fields /> : null}{show("actions") ? <Actions /> : null}{show("selection") ? <Selection /> : null}{show("overlays") ? <Overlays /> : null}{show("display") ? <Display /> : null}
  </div></div>;
}
