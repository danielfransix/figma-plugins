import { Button } from "@ds/ui/button";
import { ArrowUpIcon } from "@ds/ui/icons";
import {
  Composer,
  ComposerActionGroup,
  ComposerActions,
  ComposerInput,
  ComposerSubmit,
} from "@ds/ui/composer";
export function ComposerExample() {
  return (
    <div className="flex w-[380px] flex-col gap-3 p-2">
      <Composer>
        <ComposerInput placeholder="Ask FigLink anything..." />
        <ComposerActions>
          <ComposerActionGroup />
          <ComposerActionGroup align="end">
            <ComposerSubmit render={<Button size="icon-sm" aria-label="Send message" title="Send message" />}><ArrowUpIcon aria-hidden="true" /></ComposerSubmit>
          </ComposerActionGroup>
        </ComposerActions>
      </Composer>
      <Composer
        defaultValue={[{ type: "text", text: "Turn the selected frame into a reusable card component" }]}
      >
        <ComposerInput placeholder="Message" />
        <ComposerActions>
          <ComposerActionGroup />
          <ComposerActionGroup align="end">
            <ComposerSubmit render={<Button size="icon-sm" aria-label="Send message" title="Send message" />}><ArrowUpIcon aria-hidden="true" /></ComposerSubmit>
          </ComposerActionGroup>
        </ComposerActions>
      </Composer>
      <Composer disabled>
        <ComposerInput placeholder="Disabled composer" />
      </Composer>
    </div>
  );
}
