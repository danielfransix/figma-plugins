import { PromptStack } from "@/components/prompts/PromptStack.tsx";
import { getChatStore } from "@/host/store.ts";
let seeded = false;
function seed() {
  if (seeded) return;
  seeded = true;
  getChatStore().setState({
    connection: "connected",
    permissionRequests: [
      { requestId: "p1", chatId: "example", tool: "Bash", input: { command: "npm run build && npm test -- --run" }, description: "Run the build and tests" },
    ],
    questionRequests: [
      {
        requestId: "q1", chatId: "example",
        questions: [{
          question: "Which theme should I verify first?", header: "Theme",
          options: [{ label: "Light", description: "Default Figma light theme" }, { label: "Dark", description: "Figma dark theme" }],
          multiSelect: false,
        }],
      },
    ],
  } as never);
}
export function PromptStackExample() {
  seed();
  return (
    <div style={{ width: 380, padding: 16 }}>
      <PromptStack />
    </div>
  );
}
