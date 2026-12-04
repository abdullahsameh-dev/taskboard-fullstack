const $ = (s) => document.querySelector(s);
let mode = "signin";
async function api(path, method = "GET", body) {
  const r = await fetch("/api/" + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Request failed");
  return data;
}
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function setMode(m) {
  mode = m; const up = m === "signup";
  $("#authtitle").textContent = up ? "Create account" : "Sign in"; $("#authbtn").textContent = up ? "Sign up" : "Sign in";
  $("#swaptxt").textContent = up ? "Have an account?" : "No account?"; $("#swap").textContent = up ? "Sign in" : "Create one";
  $("#pw").autocomplete = up ? "new-password" : "current-password"; $("#autherr").textContent = "";
}
$("#swap").onclick = () => setMode(mode === "signin" ? "signup" : "signin");
$("#authform").onsubmit = async (e) => {
  e.preventDefault();
  try { const r = await api(mode === "signup" ? "signup" : "login", "POST", { email: $("#em").value, password: $("#pw").value }); enter(r.email); }
  catch (err) { $("#autherr").textContent = err.message; }
};
$("#logout").onclick = async () => { await api("logout", "POST", {}); location.reload(); };
function enter(email) { $("#auth").hidden = true; $("#app").hidden = false; $("#who").hidden = false; $("#email").textContent = email; load(); }
async function load() {
  const { tasks, stats } = await api("tasks");
  document.querySelectorAll(".col").forEach((c) => {
    const s = c.dataset.s;
    c.querySelector("ul").innerHTML = tasks.filter((t) => t.status === s).map((t) =>
      `<li data-id="${t.id}"><span>${esc(t.title)}</span><div>${["todo", "doing", "done"].filter((x) => x !== s).map((x) => `<button data-to="${x}">${x === "todo" ? "To do" : x === "doing" ? "Doing" : "Done"}</button>`).join("")}<button class="del">Delete</button></div></li>`).join("");
  });
  const n = Object.fromEntries(stats.map((r) => [r.status, r.n]));
  $("#summary").textContent = `${n.done || 0} of ${tasks.length} tasks done`;
}
$("#addform").onsubmit = async (e) => { e.preventDefault(); const t = $("#title").value.trim(); if (!t) return; await api("tasks", "POST", { title: t }); $("#title").value = ""; load(); };
$("#app").onclick = async (e) => {
  const li = e.target.closest("li"); if (!li) return; const id = li.dataset.id;
  if (e.target.classList.contains("del")) await api("tasks/" + id, "DELETE");
  else if (e.target.dataset.to) await api("tasks/" + id, "PATCH", { status: e.target.dataset.to });
  else return; load();
};
api("me").then((r) => enter(r.email)).catch(() => {});
