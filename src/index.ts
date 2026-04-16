import { readFileSync } from "node:fs";
import { CustomEditor, type ExtensionAPI, type KeybindingsManager } from "@mariozechner/pi-coding-agent";
import { matchesKey, truncateToWidth, type EditorTheme, type TUI } from "@mariozechner/pi-tui";

type CommandEntry = ReturnType<ExtensionAPI["getCommands"]>[number];

type SkillEntry = {
  commandName: string;
  skillName: string;
  description?: string;
  path: string;
  scope?: string;
};

type TriggerMatch = {
  start: number;
  end: number;
  query: string;
  key: string;
};

const MAX_RESULTS = 8;

function stripFrontmatter(markdown: string): string {
  if (!markdown.startsWith("---\n")) return markdown.trim();

  const end = markdown.indexOf("\n---\n", 4);
  if (end === -1) return markdown.trim();

  return markdown.slice(end + 5).trim();
}

function toSkillEntry(command: CommandEntry): SkillEntry | null {
  if (command.source !== "skill") return null;

  const skillName = command.name.startsWith("skill:") ? command.name.slice(6) : command.name;
  return {
    commandName: command.name,
    skillName,
    description: command.description,
    path: command.sourceInfo.path,
    scope: command.sourceInfo.scope,
  };
}

function sortSkills(skills: SkillEntry[], query: string): SkillEntry[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...skills].sort((a, b) => a.skillName.localeCompare(b.skillName));

  const score = (skill: SkillEntry): number => {
    const name = skill.skillName.toLowerCase();
    const description = (skill.description ?? "").toLowerCase();

    if (name === normalized) return 0;
    if (name.startsWith(normalized)) return 1;
    if (name.includes(normalized)) return 2;
    if (description.startsWith(normalized)) return 3;
    if (description.includes(normalized)) return 4;
    return 99;
  };

  return skills
    .filter((skill) => score(skill) < 99)
    .sort((a, b) => {
      const scoreDiff = score(a) - score(b);
      if (scoreDiff !== 0) return scoreDiff;
      return a.skillName.localeCompare(b.skillName);
    });
}

function getCursorOffset(text: string, line: number, col: number): number {
  const lines = text.split("\n");
  let offset = col;

  for (let i = 0; i < line; i++) {
    offset += (lines[i]?.length ?? 0) + 1;
  }

  return offset;
}

function findTriggerAtCursor(text: string, cursorOffset: number): TriggerMatch | null {
  let start = cursorOffset;
  while (start > 0 && !/\s/.test(text[start - 1] ?? "")) {
    start--;
  }

  const tokenPrefix = text.slice(start, cursorOffset);
  if (!tokenPrefix.startsWith("$")) return null;
  if (start > 0 && !/\s/.test(text[start - 1] ?? "")) return null;

  let end = cursorOffset;
  while (end < text.length && !/\s/.test(text[end] ?? "")) {
    end++;
  }

  const fullToken = text.slice(start, end);
  if (!fullToken.startsWith("$")) return null;

  const query = fullToken.slice(1);
  return {
    start,
    end,
    query,
    key: `${start}:${end}:${query}`,
  };
}

class SkillSearchEditor extends CustomEditor {
  private readonly editorTheme: EditorTheme;
  private readonly getSkills: () => SkillEntry[];
  private readonly skillPromptCache = new Map<string, string>();
  private activeTrigger: TriggerMatch | null = null;
  private selectedIndex = 0;
  private visibleMatches: SkillEntry[] = [];
  private dismissedTriggerKey?: string;

  constructor(
    tui: TUI,
    theme: EditorTheme,
    keybindings: KeybindingsManager,
    getSkills: () => SkillEntry[],
  ) {
    super(tui, theme, keybindings);
    this.editorTheme = theme;
    this.getSkills = getSkills;
    this.refreshSkillMenu();
  }

  private loadPrompt(skill: SkillEntry): string {
    const cached = this.skillPromptCache.get(skill.path);
    if (cached) return cached;

    try {
      const raw = readFileSync(skill.path, "utf8");
      const prompt = stripFrontmatter(raw);
      this.skillPromptCache.set(skill.path, prompt);
      return prompt;
    } catch {
      const fallback = `/${skill.commandName}`;
      this.skillPromptCache.set(skill.path, fallback);
      return fallback;
    }
  }

  private refreshSkillMenu(): void {
    const text = this.getText();
    const cursor = this.getCursor();
    const cursorOffset = getCursorOffset(text, cursor.line, cursor.col);
    const trigger = findTriggerAtCursor(text, cursorOffset);

    if (!trigger || trigger.key === this.dismissedTriggerKey) {
      this.activeTrigger = null;
      this.visibleMatches = [];
      this.selectedIndex = 0;
      return;
    }

    const matches = sortSkills(this.getSkills(), trigger.query);
    this.activeTrigger = trigger;
    this.visibleMatches = matches;

    if (matches.length === 0) {
      this.selectedIndex = 0;
    } else if (this.selectedIndex >= matches.length) {
      this.selectedIndex = matches.length - 1;
    }
  }

  private closeSkillMenu(): void {
    this.dismissedTriggerKey = this.activeTrigger?.key;
    this.activeTrigger = null;
    this.visibleMatches = [];
    this.selectedIndex = 0;
  }

  private moveSelection(delta: number): void {
    if (this.visibleMatches.length === 0) return;

    const next = this.selectedIndex + delta;
    if (next < 0) {
      this.selectedIndex = this.visibleMatches.length - 1;
    } else if (next >= this.visibleMatches.length) {
      this.selectedIndex = 0;
    } else {
      this.selectedIndex = next;
    }
  }

  private insertSelectedSkill(options?: { submit?: boolean }): void {
    if (!this.activeTrigger) return;

    const selected = this.visibleMatches[this.selectedIndex];
    if (!selected) return;

    const prompt = this.loadPrompt(selected);
    const currentText = this.getText();
    const nextText =
      currentText.slice(0, this.activeTrigger.start) + prompt + currentText.slice(this.activeTrigger.end);

    this.dismissedTriggerKey = undefined;

    if (options?.submit) {
      const submittedText = nextText.trim();
      this.setText("");
      this.refreshSkillMenu();
      if (submittedText) this.onSubmit?.(submittedText);
      return;
    }

    this.setText(nextText);
    this.refreshSkillMenu();
  }

  override handleInput(data: string): void {
    if (this.activeTrigger) {
      if (matchesKey(data, "up") || matchesKey(data, "ctrl+p") || matchesKey(data, "shift+tab")) {
        this.moveSelection(-1);
        return;
      }

      if (matchesKey(data, "down") || matchesKey(data, "ctrl+n")) {
        this.moveSelection(1);
        return;
      }

      if (matchesKey(data, "enter")) {
        if (this.visibleMatches.length > 0) {
          this.insertSelectedSkill({ submit: true });
          return;
        }
      }

      if (matchesKey(data, "tab")) {
        if (this.visibleMatches.length > 0) {
          this.insertSelectedSkill();
          return;
        }
      }

      if (matchesKey(data, "escape")) {
        this.closeSkillMenu();
        return;
      }
    }

    super.handleInput(data);
    this.dismissedTriggerKey = undefined;
    this.refreshSkillMenu();
  }

  override render(width: number): string[] {
    const lines = super.render(width);
    if (!this.activeTrigger) return lines;

    const countText = this.visibleMatches.length === 1 ? "1 skill" : `${this.visibleMatches.length} skills`;
    lines.push(this.editorTheme.borderColor(` $ skill search · ${countText} `));

    if (this.visibleMatches.length === 0) {
      lines.push(this.editorTheme.selectList.noMatch("  no matching skills"));
      lines.push(this.editorTheme.selectList.scrollInfo("  esc close"));
      return lines.map((line) => truncateToWidth(line, width));
    }

    const visible = this.visibleMatches.slice(0, MAX_RESULTS);
    for (let i = 0; i < visible.length; i++) {
      const skill = visible[i]!;
      const isSelected = i === this.selectedIndex;
      const prefix = isSelected ? this.editorTheme.selectList.selectedPrefix("› ") : "  ";
      const label = isSelected
        ? this.editorTheme.selectList.selectedText(skill.skillName)
        : skill.skillName;

      let line = prefix + label;
      if (skill.description) {
        line += " " + this.editorTheme.selectList.description(`— ${skill.description}`);
      }

      lines.push(truncateToWidth(line, width));
    }

    if (this.visibleMatches.length > MAX_RESULTS) {
      lines.push(
        truncateToWidth(
          this.editorTheme.selectList.scrollInfo(`  showing ${MAX_RESULTS} of ${this.visibleMatches.length} matches`),
          width,
        ),
      );
    }

    lines.push(
      truncateToWidth(
        this.editorTheme.selectList.scrollInfo("  ↑↓ navigate • enter send • tab insert • esc close"),
        width,
      ),
    );

    return lines.map((line) => truncateToWidth(line, width));
  }
}

export default function skillSearcherExtension(pi: ExtensionAPI) {
  const getSkills = (): SkillEntry[] =>
    pi
      .getCommands()
      .map(toSkillEntry)
      .filter((skill): skill is SkillEntry => skill !== null);

  pi.on("session_start", (_event, ctx) => {
    ctx.ui.setEditorComponent((tui, theme, keybindings) => new SkillSearchEditor(tui, theme, keybindings, getSkills));
    ctx.ui.notify("Skill search loaded: type $ to open the picker", "info");
  });
}
