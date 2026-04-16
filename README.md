# pi-skill-searcher

A pi coding agent extension that lets you type `$` in the editor to open a searchable skill picker.

When you press `Enter` or `Tab` on a highlighted result, the extension replaces the `$query` token with the selected skill's prompt body.

## What it does

- Type `$` to open the skill menu
- Keep typing to filter skills by name or description
- Use `↑` / `↓` to move through results
- Press `Enter` or `Tab` to insert the selected skill prompt into the editor
- Press `Enter` again to send the prompt to the agent

## Install

### Option 1: project-local

Clone this repo into your project and point pi at it from `.pi/settings.json`:

```json
{
  "extensions": ["./path/to/pi-skill-searcher/src/index.ts"]
}
```

### Option 2: global extension

Symlink or copy `src/index.ts` into:

- `~/.pi/agent/extensions/skill-searcher.ts`
- or `~/.pi/agent/extensions/skill-searcher/index.ts`

### Option 3: pi package

If you publish this repo, you can also add it as a package in `settings.json`.

```json
{
  "packages": ["git:github.com/mfmezger/pi-skill-searcher@main"]
}
```

## Usage

1. Start pi with the extension loaded.
2. In the editor, type `$`.
3. Pick a skill from the dropdown.
4. Press `Enter` to insert the skill prompt.
5. Press `Enter` again to send it.

## Notes

- The inserted text is the skill body with YAML frontmatter removed.
- Filtering matches on skill name and description.
- If a skill file cannot be read, the extension falls back to inserting `/<command>`.
