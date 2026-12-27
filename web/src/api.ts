import { SEED_PROJECTS, type Project } from "../../shared/schema.ts";

const BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/+$/, "");
const LS_KEY = "bigstaking:projects:v1";

export type Signer = (action: string, slug: string) => Promise<Record<string, string> | null>;

export function apiBase(): string {
  return BASE;
}

function readLocal(): Record<string, Project> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || "{}") as Record<string, Project>;
  } catch {
    return {};
  }
}

function writeLocal(map: Record<string, Project>) {
  localStorage.setItem(LS_KEY, JSON.stringify(map));
}

function newest(a: Project | undefined, b: Project | undefined): Project | undefined {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a.updatedAt) >= Date.parse(b.updatedAt) ? a : b;
}

async function remoteList(): Promise<Project[] | null> {
  if (!BASE) return null;
  try {
    const r = await fetch(BASE + "/api/projects", { headers: { Accept: "application/json" } });
    if (!r.ok) return null;
    return ((await r.json()) as { projects: Project[] }).projects;
  } catch {
    return null;
  }
}

export async function listProjects(): Promise<Project[]> {
  const map = new Map<string, Project>();
  for (const p of SEED_PROJECTS) map.set(p.slug, structuredClone(p));
  for (const p of (await remoteList()) ?? []) map.set(p.slug, newest(map.get(p.slug), p)!);
  for (const p of Object.values(readLocal())) map.set(p.slug, newest(map.get(p.slug), p)!);
  return [...map.values()];
}

export async function getProject(slug: string): Promise<Project | null> {
  const all = await listProjects();
  return all.find((p) => p.slug === slug) ?? null;
}

export interface SaveResult {
  local: true;
  remote: "ok" | "skipped" | "error";
  message: string;
}

/** Save to localStorage always; push to the Worker API when VITE_API_BASE is configured. */
export async function saveProject(p: Project, sign?: Signer, previousSlug?: string): Promise<SaveResult> {
  p.updatedAt = new Date().toISOString();
  const map = readLocal();
  if (previousSlug && previousSlug !== p.slug) delete map[previousSlug];
  map[p.slug] = structuredClone(p);
  writeLocal(map);
  if (!BASE) return { local: true, remote: "skipped", message: "Saved locally (no API configured)" };
  try {
    const exists = (await fetch(BASE + "/api/projects/" + p.slug)).ok;
    const action = exists ? "update" : "create";
    const headers: Record<string, string> = { "Content-Type": "application/json", ...((await sign?.(action, p.slug)) ?? {}) };
    const r = await fetch(BASE + "/api/projects" + (exists ? "/" + p.slug : ""), {
      method: exists ? "PUT" : "POST",
      headers,
      body: JSON.stringify(p),
    });
    if (!r.ok) {
      const body = (await r.json().catch(() => ({}))) as { error?: string; errors?: string[] };
      return { local: true, remote: "error", message: "Saved locally; API said: " + (body.errors?.join(", ") || body.error || r.status) };
    }
    return { local: true, remote: "ok", message: "Saved locally + to the BIG Staking API" };
  } catch (e) {
    return { local: true, remote: "error", message: "Saved locally; API unreachable (" + (e as Error).message + ")" };
  }
}
