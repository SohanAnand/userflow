/* ============================================================================
 * TripSplit — interactive prototype
 * Vanilla JS single-page app. No build step.
 *
 * Architecture:
 *   - `state`          : the single source of truth (trips + transient UI bits)
 *   - localStorage     : persists `state.trips` so the prototype survives refresh
 *   - route(view, ctx) : sets the current screen and re-renders
 *   - render()         : draws the active screen into #app
 *   - computeBalances / settleUp : the money math
 * ========================================================================== */

"use strict";

const STORE_KEY = "tripsplit.v1";
const $app = () => document.getElementById("app");

/* ----------------------------- utilities --------------------------------- */

const uid = () => Math.random().toString(36).slice(2, 9);

const money = (n) =>
  (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Escape user-entered text before injecting into HTML.
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const initials = (name) =>
  name.trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

// Deterministic pastel color per member name, for avatars.
const AVATAR_COLORS = [
  "bg-rose-100 text-rose-700", "bg-amber-100 text-amber-700", "bg-emerald-100 text-emerald-700",
  "bg-sky-100 text-sky-700", "bg-violet-100 text-violet-700", "bg-fuchsia-100 text-fuchsia-700",
  "bg-teal-100 text-teal-700", "bg-orange-100 text-orange-700",
];
const colorFor = (name) => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};

const fmtDateRange = (a, b) => {
  if (!a && !b) return "Dates TBD";
  const f = (d) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "?");
  return a && b ? `${f(a)} – ${f(b)}` : f(a || b);
};

/* --------------------------- persistence --------------------------------- */

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return null;
}

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ trips: state.trips }));
  } catch (_) {}
}

/* ------------------------------ seed data -------------------------------- */

function seed() {
  const lisbon = {
    id: uid(),
    name: "Lisbon Getaway",
    destination: "Lisbon, Portugal",
    startDate: "2026-07-12",
    endDate: "2026-07-18",
    members: ["Sam", "Alex", "Priya", "Jordan"],
    expenses: [
      { id: uid(), description: "Airbnb (3 nights)", amount: 480, paidBy: "Sam", splitAmong: ["Sam", "Alex", "Priya", "Jordan"] },
      { id: uid(), description: "Welcome dinner", amount: 132.4, paidBy: "Alex", splitAmong: ["Sam", "Alex", "Priya", "Jordan"] },
      { id: uid(), description: "Tram & metro passes", amount: 48, paidBy: "Priya", splitAmong: ["Sam", "Alex", "Priya", "Jordan"] },
      { id: uid(), description: "Surf lesson", amount: 90, paidBy: "Jordan", splitAmong: ["Alex", "Jordan"] },
    ],
  };
  return [lisbon];
}

/* ------------------------------- state ----------------------------------- */

const state = {
  view: "home",       // home | create | trip | addExpense | settle
  tripId: null,       // active trip for trip/addExpense/settle views
  trips: (load()?.trips) || seed(),
  draftMembers: [],   // transient: members being added on the create screen
  splitPreview: null, // transient: live per-person preview on add-expense
};

const activeTrip = () => state.trips.find((t) => t.id === state.tripId) || null;

/* ----------------------------- money math -------------------------------- */

// Net position per member: (paid) - (owed share). Positive => others owe them.
function computeBalances(trip) {
  const net = Object.fromEntries(trip.members.map((m) => [m, 0]));
  for (const e of trip.expenses) {
    const sharers = e.splitAmong.length ? e.splitAmong : trip.members;
    const share = e.amount / sharers.length;
    if (net[e.paidBy] !== undefined) net[e.paidBy] += e.amount;
    for (const m of sharers) if (net[m] !== undefined) net[m] -= share;
  }
  // round to cents
  for (const m in net) net[m] = Math.round(net[m] * 100) / 100;
  return net;
}

// Greedy minimal-transaction settle-up: match biggest debtor to biggest creditor.
function settleUp(net) {
  const creditors = Object.entries(net).filter(([, v]) => v > 0.005).map(([n, v]) => ({ n, v }));
  const debtors = Object.entries(net).filter(([, v]) => v < -0.005).map(([n, v]) => ({ n, v: -v }));
  creditors.sort((a, b) => b.v - a.v);
  debtors.sort((a, b) => b.v - a.v);

  const tx = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].v, creditors[j].v);
    tx.push({ from: debtors[i].n, to: creditors[j].n, amount: Math.round(pay * 100) / 100 });
    debtors[i].v -= pay;
    creditors[j].v -= pay;
    if (debtors[i].v < 0.005) i++;
    if (creditors[j].v < 0.005) j++;
  }
  return tx;
}

// Real shared expenses (settlement payments are excluded from the trip total / list).
const realExpenses = (trip) => trip.expenses.filter((e) => !e.isSettlement);
const tripTotal = (trip) => realExpenses(trip).reduce((s, e) => s + e.amount, 0);

/* ------------------------------ navigation ------------------------------- */

function route(view, ctx = {}) {
  state.view = view;
  if (ctx.tripId !== undefined) state.tripId = ctx.tripId;
  // reset transient state when leaving forms
  if (view !== "create") state.draftMembers = [];
  if (view !== "addExpense") state.splitPreview = null;
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  render();
}

/* -------------------------------- toast ---------------------------------- */

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById("toast");
  document.getElementById("toast-msg").textContent = msg;
  el.classList.remove("opacity-0", "translate-y-2");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("opacity-0", "translate-y-2"), 2200);
}

/* ============================== SCREENS =================================== */

function avatar(name, size = "w-9 h-9 text-sm") {
  return `<span class="grid place-items-center ${size} rounded-full font-semibold ${colorFor(name)}" title="${esc(name)}">${esc(initials(name))}</span>`;
}

/* ---- Screen 1: Home / trips list ---- */
function viewHome() {
  const cards = state.trips
    .map((t) => {
      const total = tripTotal(t);
      const avatars = t.members.slice(0, 4).map((m) => `<span class="-ml-1.5 ring-2 ring-white rounded-full">${avatar(m, "w-7 h-7 text-xs")}</span>`).join("");
      const extra = t.members.length > 4 ? `<span class="-ml-1.5 grid place-items-center w-7 h-7 rounded-full bg-slate-100 text-slate-500 text-xs font-semibold ring-2 ring-white">+${t.members.length - 4}</span>` : "";
      return `
        <button data-open-trip="${t.id}" class="text-left group bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-lg hover:shadow-slate-200/60 transition p-5 flex flex-col gap-4">
          <div class="flex items-start justify-between gap-3">
            <div>
              <h3 class="font-bold text-slate-900 text-lg leading-tight group-hover:text-brand-600 transition">${esc(t.name)}</h3>
              <p class="text-sm text-slate-500 mt-0.5">${esc(t.destination || "No destination")}</p>
            </div>
            <span class="shrink-0 text-xs font-medium text-slate-500 bg-slate-50 border border-slate-200 rounded-full px-2.5 py-1">${esc(fmtDateRange(t.startDate, t.endDate))}</span>
          </div>
          <div class="flex items-center justify-between">
            <div class="flex items-center">${avatars}${extra}</div>
            <div class="text-right">
              <div class="text-xs text-slate-400 uppercase tracking-wide font-medium">Total</div>
              <div class="font-bold text-slate-900">${money(total)}</div>
            </div>
          </div>
        </button>`;
    })
    .join("");

  $app().innerHTML = `
    <section class="flex flex-col gap-6">
      <div class="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 class="text-3xl font-extrabold tracking-tight text-slate-900">Your trips</h1>
          <p class="text-slate-500 mt-1">Track shared expenses and settle up without the awkward math.</p>
        </div>
        <button data-nav="create" class="self-start sm:self-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold bg-brand-500 text-white hover:bg-brand-600 shadow-sm shadow-brand-500/30 transition">
          <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          New trip
        </button>
      </div>
      ${
        state.trips.length
          ? `<div class="grid sm:grid-cols-2 gap-4">${cards}</div>`
          : `<div class="grid place-items-center text-center py-20 bg-white rounded-2xl border border-dashed border-slate-300">
               <div class="max-w-sm">
                 <div class="mx-auto mb-4 grid place-items-center w-14 h-14 rounded-2xl bg-brand-50 text-brand-500">
                   <svg viewBox="0 0 24 24" class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7h18M3 12h18M3 17h18"/></svg>
                 </div>
                 <h3 class="font-bold text-slate-900 text-lg">No trips yet</h3>
                 <p class="text-slate-500 text-sm mt-1 mb-4">Create your first trip to start splitting expenses.</p>
                 <button data-nav="create" class="px-4 py-2.5 rounded-xl font-semibold bg-brand-500 text-white hover:bg-brand-600 transition">Create a trip</button>
               </div>
             </div>`
      }
    </section>`;
}

/* ---- Screen 2: Create trip ---- */
function viewCreate() {
  const chips = state.draftMembers
    .map(
      (m, i) => `
      <span class="inline-flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-full bg-slate-100 border border-slate-200 text-sm">
        ${avatar(m, "w-6 h-6 text-[11px]")}
        <span class="font-medium text-slate-700">${esc(m)}</span>
        <button type="button" data-remove-member="${i}" class="text-slate-400 hover:text-rose-500 transition" aria-label="Remove ${esc(m)}">
          <svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </span>`
    )
    .join("");

  $app().innerHTML = `
    <section class="max-w-2xl mx-auto">
      <button data-nav="home" class="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 mb-4 transition">
        <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg> Back to trips
      </button>
      <div class="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8">
        <h1 class="text-2xl font-extrabold tracking-tight text-slate-900">Create a new trip</h1>
        <p class="text-slate-500 mt-1 mb-6">Name your trip and add the people splitting costs.</p>

        <form id="create-form" class="flex flex-col gap-5" novalidate>
          <div>
            <label class="block text-sm font-semibold text-slate-700 mb-1.5">Trip name <span class="text-rose-500">*</span></label>
            <input name="name" required placeholder="e.g. Lisbon Getaway"
              class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 outline-none transition" />
            <p data-err="name" class="text-rose-500 text-xs mt-1 hidden">Please enter a trip name.</p>
          </div>

          <div>
            <label class="block text-sm font-semibold text-slate-700 mb-1.5">Destination</label>
            <input name="destination" placeholder="e.g. Lisbon, Portugal"
              class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 outline-none transition" />
          </div>

          <div class="grid grid-cols-2 gap-4">
            <div>
              <label class="block text-sm font-semibold text-slate-700 mb-1.5">Start date</label>
              <input type="date" name="startDate" class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 outline-none transition" />
            </div>
            <div>
              <label class="block text-sm font-semibold text-slate-700 mb-1.5">End date</label>
              <input type="date" name="endDate" class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 outline-none transition" />
            </div>
          </div>

          <div>
            <label class="block text-sm font-semibold text-slate-700 mb-1.5">Members <span class="text-rose-500">*</span></label>
            <div class="flex gap-2">
              <input id="member-input" placeholder="Type a name and press Enter"
                class="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 outline-none transition" />
              <button type="button" id="add-member" class="shrink-0 px-4 rounded-xl font-semibold bg-slate-900 text-white hover:bg-slate-700 transition">Add</button>
            </div>
            <p data-err="members" class="text-rose-500 text-xs mt-1 hidden">Add at least one member.</p>
            <div id="member-chips" class="flex flex-wrap gap-2 mt-3">${chips || `<span class="text-sm text-slate-400">No members added yet.</span>`}</div>
          </div>

          <div class="flex items-center justify-end gap-3 pt-2">
            <button type="button" data-nav="home" class="px-4 py-2.5 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 transition">Cancel</button>
            <button type="submit" class="px-5 py-2.5 rounded-xl font-semibold bg-brand-500 text-white hover:bg-brand-600 shadow-sm shadow-brand-500/30 transition">Create trip</button>
          </div>
        </form>
      </div>
    </section>`;
}

/* ---- Screen 3: Trip dashboard ---- */
function viewTrip() {
  const trip = activeTrip();
  if (!trip) return route("home");
  const total = tripTotal(trip);
  const net = computeBalances(trip);
  const perPerson = trip.members.length ? total / trip.members.length : 0;
  const expenses = realExpenses(trip);

  const expenseRows = expenses.length
    ? expenses
        .slice()
        .reverse()
        .map((e) => {
          const sharers = e.splitAmong.length ? e.splitAmong : trip.members;
          return `
          <div class="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 transition">
            ${avatar(e.paidBy)}
            <div class="min-w-0 flex-1">
              <div class="font-semibold text-slate-800 truncate">${esc(e.description)}</div>
              <div class="text-xs text-slate-500">${esc(e.paidBy)} paid · split ${sharers.length} way${sharers.length > 1 ? "s" : ""}</div>
            </div>
            <div class="text-right">
              <div class="font-bold text-slate-900">${money(e.amount)}</div>
              <div class="text-xs text-slate-400">${money(e.amount / sharers.length)}/person</div>
            </div>
          </div>`;
        })
        .join("")
    : `<div class="px-4 py-10 text-center text-sm text-slate-400">No expenses yet — add the first one.</div>`;

  const balanceRows = trip.members
    .map((m) => {
      const v = net[m] || 0;
      const settled = Math.abs(v) < 0.005;
      const tag = settled
        ? `<span class="text-sm font-medium text-slate-400">settled up</span>`
        : v > 0
        ? `<span class="text-sm font-semibold text-emerald-600">gets back ${money(v)}</span>`
        : `<span class="text-sm font-semibold text-rose-600">owes ${money(-v)}</span>`;
      return `
        <div class="flex items-center gap-3 px-4 py-3">
          ${avatar(m)}
          <span class="flex-1 font-medium text-slate-700">${esc(m)}</span>
          ${tag}
        </div>`;
    })
    .join("");

  $app().innerHTML = `
    <section class="flex flex-col gap-6">
      <button data-nav="home" class="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 transition w-max">
        <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg> All trips
      </button>

      <!-- Trip header -->
      <div class="bg-gradient-to-br from-brand-500 to-brand-700 rounded-2xl p-6 sm:p-7 text-white shadow-lg shadow-brand-500/20">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight">${esc(trip.name)}</h1>
            <p class="text-brand-100 mt-1">${esc(trip.destination || "No destination")} · ${esc(fmtDateRange(trip.startDate, trip.endDate))}</p>
          </div>
          <div class="text-right">
            <div class="text-xs uppercase tracking-wide text-brand-100/80 font-semibold">Total spent</div>
            <div class="text-3xl font-extrabold">${money(total)}</div>
            <div class="text-xs text-brand-100/90 mt-0.5">${money(perPerson)} per person</div>
          </div>
        </div>
        <div class="flex items-center gap-3 mt-5">
          <button data-add-expense class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-semibold bg-white text-brand-700 hover:bg-brand-50 transition">
            <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg> Add expense
          </button>
          <button data-settle class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-semibold bg-brand-600/40 text-white border border-white/30 hover:bg-brand-600/60 transition">
            <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17l10-10M7 7h10v10"/></svg> Settle up
          </button>
        </div>
      </div>

      <div class="grid md:grid-cols-5 gap-5">
        <!-- Expenses -->
        <div class="md:col-span-3 bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div class="flex items-center justify-between px-4 py-3 border-b border-slate-100">
            <h2 class="font-bold text-slate-900">Expenses</h2>
            <span class="text-xs font-medium text-slate-400">${expenses.length} item${expenses.length === 1 ? "" : "s"}</span>
          </div>
          <div class="divide-y divide-slate-100">${expenseRows}</div>
        </div>
        <!-- Balances -->
        <div class="md:col-span-2 bg-white rounded-2xl border border-slate-200 overflow-hidden h-max">
          <div class="px-4 py-3 border-b border-slate-100">
            <h2 class="font-bold text-slate-900">Balances</h2>
          </div>
          <div class="divide-y divide-slate-100">${balanceRows}</div>
        </div>
      </div>
    </section>`;
}

/* ---- Screen 4: Add expense ---- */
function viewAddExpense() {
  const trip = activeTrip();
  if (!trip) return route("home");

  const memberOptions = trip.members.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join("");
  const splitChecks = trip.members
    .map(
      (m) => `
      <label class="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50 transition">
        <input type="checkbox" name="split" value="${esc(m)}" checked class="split-box w-4 h-4 rounded accent-brand-500" />
        ${avatar(m, "w-6 h-6 text-[11px]")}
        <span class="text-sm font-medium text-slate-700">${esc(m)}</span>
      </label>`
    )
    .join("");

  $app().innerHTML = `
    <section class="max-w-2xl mx-auto">
      <button data-open-trip="${trip.id}" class="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 mb-4 transition">
        <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg> Back to ${esc(trip.name)}
      </button>
      <div class="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8">
        <h1 class="text-2xl font-extrabold tracking-tight text-slate-900">Add an expense</h1>
        <p class="text-slate-500 mt-1 mb-6">Log who paid and who shares the cost.</p>

        <form id="expense-form" class="flex flex-col gap-5" novalidate>
          <div>
            <label class="block text-sm font-semibold text-slate-700 mb-1.5">Description <span class="text-rose-500">*</span></label>
            <input name="description" required placeholder="e.g. Dinner at Time Out Market"
              class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 outline-none transition" />
            <p data-err="description" class="text-rose-500 text-xs mt-1 hidden">Please add a description.</p>
          </div>

          <div class="grid grid-cols-2 gap-4">
            <div>
              <label class="block text-sm font-semibold text-slate-700 mb-1.5">Amount <span class="text-rose-500">*</span></label>
              <div class="relative">
                <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">$</span>
                <input id="amount-input" name="amount" type="number" min="0" step="0.01" required placeholder="0.00"
                  class="w-full rounded-xl border border-slate-300 pl-7 pr-3.5 py-2.5 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 outline-none transition" />
              </div>
              <p data-err="amount" class="text-rose-500 text-xs mt-1 hidden">Enter an amount greater than 0.</p>
            </div>
            <div>
              <label class="block text-sm font-semibold text-slate-700 mb-1.5">Paid by</label>
              <select name="paidBy" class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 bg-white focus:border-brand-400 focus:ring-2 focus:ring-brand-100 outline-none transition">${memberOptions}</select>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="block text-sm font-semibold text-slate-700">Split among <span class="text-rose-500">*</span></label>
              <span id="split-preview" class="text-xs font-semibold text-brand-600"></span>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">${splitChecks}</div>
            <p data-err="split" class="text-rose-500 text-xs mt-1 hidden">Select at least one person.</p>
          </div>

          <div class="flex items-center justify-end gap-3 pt-2">
            <button type="button" data-open-trip="${trip.id}" class="px-4 py-2.5 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 transition">Cancel</button>
            <button type="submit" class="px-5 py-2.5 rounded-xl font-semibold bg-brand-500 text-white hover:bg-brand-600 shadow-sm shadow-brand-500/30 transition">Save expense</button>
          </div>
        </form>
      </div>
    </section>`;

  updateSplitPreview();
}

// Live per-person preview as the amount / split selection change.
function updateSplitPreview() {
  const amountEl = document.getElementById("amount-input");
  const previewEl = document.getElementById("split-preview");
  if (!amountEl || !previewEl) return;
  const amount = parseFloat(amountEl.value) || 0;
  const checked = [...document.querySelectorAll(".split-box:checked")].length;
  previewEl.textContent = checked > 0 && amount > 0 ? `${money(amount / checked)} each (${checked})` : "";
}

/* ---- Screen 5: Settle up ---- */
function viewSettle() {
  const trip = activeTrip();
  if (!trip) return route("home");
  const net = computeBalances(trip);
  const tx = settleUp(net);

  const body = tx.length
    ? tx
        .map(
          (t, i) => `
        <div class="flex items-center gap-3 px-4 py-4">
          ${avatar(t.from)}
          <svg viewBox="0 0 24 24" class="w-5 h-5 text-slate-300" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
          ${avatar(t.to)}
          <div class="flex-1">
            <span class="font-semibold text-slate-800">${esc(t.from)}</span>
            <span class="text-slate-500"> pays </span>
            <span class="font-semibold text-slate-800">${esc(t.to)}</span>
          </div>
          <span class="font-bold text-slate-900 mr-1">${money(t.amount)}</span>
          <button data-settle-tx="${i}" class="px-3 py-1.5 rounded-lg text-sm font-semibold bg-emerald-500 text-white hover:bg-emerald-600 transition">Mark settled</button>
        </div>`
        )
        .join("")
    : `<div class="px-4 py-12 text-center">
         <div class="mx-auto mb-3 grid place-items-center w-12 h-12 rounded-full bg-emerald-50 text-emerald-500">
           <svg viewBox="0 0 24 24" class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
         </div>
         <h3 class="font-bold text-slate-900">All settled up! 🎉</h3>
         <p class="text-sm text-slate-500 mt-1">Everyone's even — no payments needed.</p>
       </div>`;

  $app().innerHTML = `
    <section class="max-w-2xl mx-auto flex flex-col gap-5">
      <button data-open-trip="${trip.id}" class="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 transition w-max">
        <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg> Back to ${esc(trip.name)}
      </button>
      <div>
        <h1 class="text-2xl font-extrabold tracking-tight text-slate-900">Settle up</h1>
        <p class="text-slate-500 mt-1">The simplest set of payments to make everyone even.</p>
      </div>
      <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden divide-y divide-slate-100">${body}</div>
      ${tx.length ? `<p class="text-xs text-slate-400 text-center">Marking a payment as settled records it and recalculates the remaining balances.</p>` : ""}
    </section>`;
}

/* ============================== RENDER ==================================== */

function render() {
  const screens = { home: viewHome, create: viewCreate, trip: viewTrip, addExpense: viewAddExpense, settle: viewSettle };
  (screens[state.view] || viewHome)();
  // reflect active nav
  document.querySelectorAll("[data-nav]").forEach((b) => b.classList.toggle("ring-2", false));
}

/* ========================= EVENT DELEGATION =============================== */

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-nav], [data-open-trip], [data-add-expense], [data-settle], [data-remove-member], [data-settle-tx], #add-member");
  if (!t) return;

  if (t.dataset.nav) return route(t.dataset.nav);
  if (t.dataset.openTrip) return route("trip", { tripId: t.dataset.openTrip });
  if (t.hasAttribute("data-add-expense")) return route("addExpense");
  if (t.hasAttribute("data-settle")) return route("settle");

  if (t.dataset.removeMember !== undefined) {
    state.draftMembers.splice(Number(t.dataset.removeMember), 1);
    return viewCreate();
  }

  if (t.id === "add-member") return addDraftMember();

  if (t.dataset.settleTx !== undefined) return markSettled(Number(t.dataset.settleTx));
});

// brand logo + reset (outside #app, so bind directly)
document.getElementById("brand-home").addEventListener("click", () => route("home"));
document.getElementById("reset-data").addEventListener("click", () => {
  if (confirm("Reset the prototype to its original demo data?")) {
    state.trips = seed();
    save();
    route("home");
    toast("Demo data reset");
  }
});

/* form submits + live inputs (delegated where dynamic) */
document.addEventListener("submit", (e) => {
  if (e.target.id === "create-form") {
    e.preventDefault();
    submitCreate(e.target);
  } else if (e.target.id === "expense-form") {
    e.preventDefault();
    submitExpense(e.target);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.target.id === "member-input" && e.key === "Enter") {
    e.preventDefault();
    addDraftMember();
  }
});

document.addEventListener("input", (e) => {
  if (e.target.id === "amount-input") updateSplitPreview();
});
document.addEventListener("change", (e) => {
  if (e.target.classList && e.target.classList.contains("split-box")) updateSplitPreview();
});

/* --------------------------- form handlers ------------------------------- */

function addDraftMember() {
  const input = document.getElementById("member-input");
  if (!input) return;
  const name = input.value.trim();
  if (!name) return;
  if (state.draftMembers.some((m) => m.toLowerCase() === name.toLowerCase())) {
    toast(`${name} is already added`);
    input.value = "";
    return;
  }
  state.draftMembers.push(name);
  viewCreate();
  // restore focus to the (re-rendered) input for fast multi-add
  const again = document.getElementById("member-input");
  if (again) again.focus();
}

function showError(form, field, show) {
  const el = form.querySelector(`[data-err="${field}"]`);
  if (el) el.classList.toggle("hidden", !show);
}

function submitCreate(form) {
  const data = new FormData(form);
  const name = (data.get("name") || "").toString().trim();
  const ok = { name: !!name, members: state.draftMembers.length > 0 };
  showError(form, "name", !ok.name);
  showError(form, "members", !ok.members);
  if (!ok.name || !ok.members) return;

  const trip = {
    id: uid(),
    name,
    destination: (data.get("destination") || "").toString().trim(),
    startDate: (data.get("startDate") || "").toString(),
    endDate: (data.get("endDate") || "").toString(),
    members: [...state.draftMembers],
    expenses: [],
  };
  state.trips.push(trip);
  save();
  route("trip", { tripId: trip.id });
  toast(`"${trip.name}" created`);
}

function submitExpense(form) {
  const trip = activeTrip();
  if (!trip) return route("home");
  const data = new FormData(form);
  const description = (data.get("description") || "").toString().trim();
  const amount = parseFloat(data.get("amount"));
  const paidBy = (data.get("paidBy") || trip.members[0]).toString();
  const splitAmong = [...form.querySelectorAll(".split-box:checked")].map((c) => c.value);

  const ok = { description: !!description, amount: amount > 0, split: splitAmong.length > 0 };
  showError(form, "description", !ok.description);
  showError(form, "amount", !ok.amount);
  showError(form, "split", !ok.split);
  if (!ok.description || !ok.amount || !ok.split) return;

  trip.expenses.push({ id: uid(), description, amount: Math.round(amount * 100) / 100, paidBy, splitAmong });
  save();
  route("trip", { tripId: trip.id });
  toast("Expense added");
}

// Marking a transaction settled = record a balancing expense so nets update.
function markSettled(index) {
  const trip = activeTrip();
  if (!trip) return route("home");
  const tx = settleUp(computeBalances(trip));
  const t = tx[index];
  if (!t) return;
  // A payment from->to reduces what `from` owes: model it as `from` paying `to` directly.
  trip.expenses.push({
    id: uid(),
    description: `Settlement: ${t.from} → ${t.to}`,
    amount: t.amount,
    paidBy: t.from,
    splitAmong: [t.to],
    isSettlement: true,
  });
  save();
  viewSettle();
  toast(`${t.from} paid ${t.to} ${money(t.amount)}`);
}

/* ------------------------------- boot ------------------------------------ */
render();
