import "./styles.css";
import { getProject } from "./api.ts";
import { mountHome } from "./home.ts";
import { mountPortal } from "./portal.ts";
import { mountStudio } from "./studio.ts";
import { h } from "./util.ts";

const app = document.getElementById("app")!;
let cleanup: (() => void) | null = null;

function nav(active: string) {
  return h(
    "nav",
    { class: "topnav" },
    h("a", { class: "brand", href: "#/" }, h("span", { class: "brand-mark" }, "B"), "BIG Staking"),
    h(
      "div",
      { class: "topnav-links" },
      h("a", { href: "#/", class: active === "home" ? "on" : "" }, "Directory"),
      h("a", { href: "#/admin", class: active === "admin" ? "on" : "", "data-testid": "nav-studio" }, "Founder Studio"),
    ),
  );
}

async function route() {
  cleanup?.();
  cleanup = null;
  const hash = location.hash.replace(/^#/, "") || "/";
  const parts = hash.split("/").filter(Boolean);
  window.scrollTo(0, 0);

  if (parts[0] === "s" && parts[1]) {
    const p = await getProject(decodeURIComponent(parts[1]));
    document.body.className = "route-portal";
    if (!p) {
      app.replaceChildren(nav(""), h("div", { class: "notfound" }, h("h1", null, "Pool not found"), h("a", { class: "btn", href: "#/" }, "Back to directory")));
      return;
    }
    document.title = p.name + " Staking";
    const host = h("div", { class: "portal-page" });
    app.replaceChildren(host, h("a", { class: "floating-home", href: "#/" }, "← BIG Staking"));
    const handle = mountPortal(host, p);
    cleanup = () => handle.destroy();
    return;
  }

  if (parts[0] === "admin") {
    document.body.className = "route-admin";
    document.title = "Founder Studio — BIG Staking";
    const p = parts[1] ? await getProject(decodeURIComponent(parts[1])) : null;
    const host = h("div", { class: "studio-page" });
    app.replaceChildren(nav("admin"), host);
    cleanup = mountStudio(host, p);
    return;
  }

  document.body.className = "route-home";
  document.title = "BIG Staking — Multichain NFT Staking";
  const host = h("div");
  app.replaceChildren(nav("home"), host);
  await mountHome(host);
}

window.addEventListener("hashchange", () => void route());
void route();
