const STORAGE_KEY = "palworld-constructor-project-v2";
const CUSTOM_DATA_KEY = "palworld-constructor-custom-data-v2";
const VALID_VIEWS = new Set(["tree", "base", "craft", "direct"]);

const baseData = window.PALWORLD_DATA || { meta: {}, recipes: [] };
let data = loadCustomData() || baseData;
let recipes = sanitizeRecipes(data.recipes);
let indexes = buildIndexes(recipes);

const state = {
  query: "",
  category: "all",
  selectedId: recipes[0]?.id || "",
  view: "tree",
  expand: true,
  batch: true,
  targets: [],
  inventory: {},
};

const MIN_TREE_SCALE = 0.5;
const MAGNIFIER_POWER = 2.15;
let treeFitFrame = 0;
let sourceModal = null;
let lastSourceTrigger = null;
let pendingSourceTarget = "";

const els = {
  searchInput: document.querySelector("#searchInput"),
  categoryFilter: document.querySelector("#categoryFilter"),
  datasetCount: document.querySelector("#datasetCount"),
  snapshotLabel: document.querySelector("#snapshotLabel"),
  recipeList: document.querySelector("#recipeList"),
  targetList: document.querySelector("#targetList"),
  resultList: document.querySelector("#resultList"),
  detailTitle: document.querySelector("#detailTitle"),
  detailBody: document.querySelector("#detailBody"),
  expandToggle: document.querySelector("#expandToggle"),
  batchToggle: document.querySelector("#batchToggle"),
  progressText: document.querySelector("#progressText"),
  missingText: document.querySelector("#missingText"),
  progressBar: document.querySelector("#progressBar"),
  exportProjectBtn: document.querySelector("#exportProjectBtn"),
  importFile: document.querySelector("#importFile"),
  resetBtn: document.querySelector("#resetBtn"),
  clearInventoryBtn: document.querySelector("#clearInventoryBtn"),
  emptyTemplate: document.querySelector("#emptyTemplate"),
};

restoreProject();
applyHashAction();
bindEvents();
renderAll();

function sanitizeRecipes(sourceRecipes) {
  return (sourceRecipes || [])
    .filter((recipe) => recipe && recipe.name && Array.isArray(recipe.ingredients))
    .map((recipe) => ({
      ...recipe,
      output: positiveNumber(recipe.output, 1),
      ingredients: recipe.ingredients
        .filter((ingredient) => ingredient && ingredient.name && positiveNumber(ingredient.qty, 0) > 0)
        .map((ingredient) => ({
          ...ingredient,
          qty: positiveNumber(ingredient.qty, 0),
        })),
    }));
}

function buildIndexes(sourceRecipes) {
  const byId = new Map();
  const byName = new Map();
  const icons = new Map();

  for (const recipe of sourceRecipes) {
    byId.set(recipe.id, recipe);
    rememberIcon(icons, recipe.name, recipe.icon);

    for (const ingredient of recipe.ingredients) {
      rememberIcon(icons, ingredient.name, ingredient.icon);
    }
  }

  for (const recipe of sourceRecipes) {
    const key = normalizeName(recipe.name);
    const current = byName.get(key);
    const shouldReplace = !current || recipeNamePriority(recipe) < recipeNamePriority(current);

    if (shouldReplace) byName.set(key, recipe);
  }

  return { byId, byName, icons };
}

function rememberIcon(map, name, icon) {
  if (name && icon && !map.has(normalizeName(name))) {
    map.set(normalizeName(name), icon);
  }
}

function catalogCategory(recipe) {
  return recipe.category || recipeKindLabel(recipe.kind);
}

function recipeKindLabel(kind) {
  return (
    {
      construction: "Construcción",
      armor: "Armadura",
      weapon: "Arma",
      ammo: "Munición",
      "pal-gear": "Equipamiento Pal",
      item: "Material",
    }[kind] || "Receta"
  );
}

function kindSort(kind) {
  return { construction: 0, armor: 1, weapon: 2, ammo: 3, "pal-gear": 4, item: 5 }[kind] ?? 9;
}

function recipeNamePriority(recipe) {
  return { item: 0, ammo: 0, armor: 1, weapon: 1, "pal-gear": 1, construction: 2 }[recipe.kind] ?? 3;
}

function bindEvents() {
  els.searchInput.addEventListener("input", (event) => {
    state.query = event.target.value;
    renderRecipeList();
  });

  els.categoryFilter.addEventListener("change", (event) => {
    state.category = event.target.value;
    renderRecipeList();
  });

  els.recipeList.addEventListener("click", (event) => {
    const addButton = event.target.closest("[data-add]");
    const selected = event.target.closest("[data-select]");

    if (addButton) {
      addTarget(addButton.dataset.add);
      return;
    }

    if (selected) {
      selectRecipe(selected.dataset.select);
    }
  });

  els.recipeList.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const selected = event.target.closest("[data-select]");
    if (selected) selectRecipe(selected.dataset.select);
  });

  els.targetList.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]");
    if (!action) return;
    const id = action.dataset.id;
    const target = state.targets.find((item) => item.id === id);
    if (!target && action.dataset.action !== "remove") return;

    if (action.dataset.action === "inc") target.qty += 1;
    if (action.dataset.action === "dec") target.qty = Math.max(1, target.qty - 1);
    if (action.dataset.action === "remove") {
      state.targets = state.targets.filter((item) => item.id !== id);
    }

    saveProject();
    renderTargetsAndResults();
  });

  els.targetList.addEventListener("input", (event) => {
    const input = event.target.closest("[data-target-qty]");
    if (!input) return;
    const target = state.targets.find((item) => item.id === input.dataset.targetQty);
    if (!target) return;
    target.qty = Math.max(1, Math.floor(positiveNumber(input.value, 1)));
    saveProject();
    renderTargetsAndResults();
  });

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.view = tab.dataset.view;
      renderTabs();
      renderResults();
    });
  });

  els.resultList.addEventListener("input", (event) => {
    const input = event.target.closest("[data-have]");
    if (!input) return;
    setInventory(input.dataset.have, positiveNumber(input.value, 0));
    updateInventoryRowPreview(input);
    updateProgressPreview();
    saveProject();
    renderDetails();
  });

  els.resultList.addEventListener("change", (event) => {
    const input = event.target.closest("[data-have]");
    if (!input) return;
    setInventory(input.dataset.have, positiveNumber(input.value, 0));
    saveProject();
    renderResults();
    renderDetails();
  });

  els.resultList.addEventListener("keydown", (event) => {
    const input = event.target.closest("[data-have]");
    if (!input || event.key !== "Enter") return;
    input.blur();
  });

  els.resultList.addEventListener("click", (event) => {
    const sourceCard = event.target.closest("[data-source-card]");
    if (sourceCard && state.view === "tree") {
      openSourceModal(sourceCard);
      return;
    }

    const done = event.target.closest("[data-done]");
    if (!done) return;
    setInventory(done.dataset.done, positiveNumber(done.dataset.amount, 0));
    saveProject();
    renderResults();
    renderDetails();
  });

  els.detailBody.addEventListener("click", (event) => {
    const done = event.target.closest("[data-ready-done]");
    if (!done) return;
    markReadyCraftDone(
      done.dataset.readyDone,
      positiveNumber(done.dataset.amount, 0),
      positiveNumber(done.dataset.produced, 0),
    );
    saveProject();
    renderTargetsAndResults();
  });

  els.expandToggle.addEventListener("change", (event) => {
    state.expand = event.target.checked;
    saveProject();
    renderResults();
  });

  els.batchToggle.addEventListener("change", (event) => {
    state.batch = event.target.checked;
    saveProject();
    renderResults();
  });

  window.addEventListener("resize", () => {
    if (state.view === "tree") scheduleHierarchyFit();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sourceModal?.classList.contains("open")) {
      closeSourceModal();
    }
  });

  els.resultList.addEventListener("pointermove", (event) => {
    if (state.view !== "tree") return;
    const canvas = event.target.closest("[data-tree-canvas]");
    if (canvas) updateTreeMagnifier(canvas, event);
  });

  els.resultList.addEventListener("pointerout", (event) => {
    const canvas = event.target.closest("[data-tree-canvas]");
    if (canvas && !canvas.contains(event.relatedTarget)) hideTreeMagnifier(canvas);
  });

  els.resultList.addEventListener(
    "scroll",
    (event) => {
      if (event.target?.matches?.("[data-tree-canvas]")) {
        refreshTreeMagnifier(event.target);
      }
    },
    true,
  );

  els.exportProjectBtn.addEventListener("click", exportProject);
  els.importFile.addEventListener("change", importFile);
  els.clearInventoryBtn.addEventListener("click", clearInventory);

  els.resetBtn.addEventListener("click", () => {
    if (!state.targets.length && !Object.keys(state.inventory).length) return;
    const ok = window.confirm("Vaciar objetivos e inventario?");
    if (!ok) return;
    state.targets = [];
    state.inventory = {};
    saveProject();
    renderTargetsAndResults();
  });
}

function renderAll() {
  renderCategoryFilter();
  renderRecipeList();
  renderTargetsAndResults();
  renderDetails();
}

function renderCategoryFilter() {
  const counts = new Map();
  for (const recipe of recipes) {
    const category = catalogCategory(recipe);
    counts.set(category, (counts.get(category) || 0) + 1);
  }

  const categories = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  els.categoryFilter.innerHTML = [
    `<option value="all">Todas</option>`,
    ...categories.map(([category, count]) => `<option value="${escapeAttr(category)}">${escapeHtml(category)} (${count})</option>`),
  ].join("");
  els.categoryFilter.value = state.category;
  els.datasetCount.textContent = `${recipes.length} recetas`;
  els.snapshotLabel.textContent = data.meta?.snapshot || "";
}

function renderRecipeList() {
  const query = normalizeName(state.query);
  const filtered = recipes
    .filter((recipe) => {
      const category = catalogCategory(recipe);
      if (state.category !== "all" && category !== state.category) return false;
      if (!query) return true;

      const haystack = [
        recipe.name,
        recipe.category,
        recipe.kind,
        ...recipe.ingredients.map((ingredient) => ingredient.name),
      ]
        .map(normalizeName)
        .join(" ");

      return haystack.includes(query);
    })
    .sort((a, b) => {
      if (a.kind !== b.kind) return kindSort(a.kind) - kindSort(b.kind);
      return a.name.localeCompare(b.name);
    });

  els.recipeList.innerHTML = filtered.length
    ? filtered.map(recipeCardHtml).join("")
    : emptyStateHtml("No encontre recetas.", "Proba otro nombre o cambia la categoria.");
}

function recipeCardHtml(recipe) {
  const level = recipe.level ? `Lv. ${recipe.level}` : recipe.output > 1 ? `x${fmt(recipe.output)}` : "";
  const active = recipe.id === state.selectedId ? " active" : "";
  const category = catalogCategory(recipe);

  return `
    <div class="recipe-card${active}" data-select="${escapeAttr(recipe.id)}" tabindex="0">
      ${imageHtml(recipe.icon, recipe.name, "thumb")}
      <div class="item-main">
        <span class="item-title">${escapeHtml(recipe.name)}</span>
        <span class="item-meta">${escapeHtml(category)}${level ? ` - ${escapeHtml(level)}` : ""}</span>
      </div>
      <button class="add-button" type="button" data-add="${escapeAttr(recipe.id)}" title="Agregar" aria-label="Agregar ${escapeAttr(recipe.name)}">+</button>
    </div>
  `;
}

function renderTargetsAndResults() {
  renderTargets();
  renderResults();
  renderDetails();
}

function renderTargets() {
  const rows = state.targets
    .map((target) => {
      const recipe = indexes.byId.get(target.id);
      if (!recipe) return "";

      return `
        <div class="target-row">
          ${imageHtml(recipe.icon, recipe.name, "thumb")}
          <div class="item-main">
            <span class="item-title">${escapeHtml(recipe.name)}</span>
            <span class="item-meta">${escapeHtml(recipe.category || recipe.kind)}${recipe.output > 1 ? ` - produce ${fmt(recipe.output)}` : ""}</span>
          </div>
          <div class="target-controls">
            <button class="small-button" type="button" data-action="dec" data-id="${escapeAttr(target.id)}" aria-label="Restar">-</button>
            <input class="qty-input" data-target-qty="${escapeAttr(target.id)}" type="number" min="1" step="1" value="${target.qty}" aria-label="Cantidad" />
            <button class="small-button" type="button" data-action="inc" data-id="${escapeAttr(target.id)}" aria-label="Sumar">+</button>
            <button class="small-button" type="button" data-action="remove" data-id="${escapeAttr(target.id)}" aria-label="Quitar">x</button>
          </div>
        </div>
      `;
    })
    .filter(Boolean);

  els.targetList.innerHTML = rows.length
    ? rows.join("")
    : emptyStateHtml("Nada elegido todavia.", "Agrega estructuras desde el catalogo.");
}

function renderTabs() {
  document.body.classList.toggle("tree-mode", state.view === "tree");

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.view === state.view);
  });
}

function renderResults() {
  els.expandToggle.checked = state.expand;
  els.batchToggle.checked = state.batch;
  renderTabs();

  if (!state.targets.length) {
    els.resultList.innerHTML = emptyStateHtml("Sin resultados.", "Los calculos aparecen al agregar objetivos.");
    updateProgress([]);
    return;
  }

  const gross = calculate(false);
  const net = calculate(true);
  let rows = [];

  if (state.view === "tree") {
    const trees = buildProjectTrees(true);
    els.resultList.innerHTML = trees.length
      ? `<div class="tree-list">${trees.map((tree) => targetTreeHtml(tree)).join("")}</div>`
      : emptyStateHtml("Sin árbol.", "Agrega objetivos para ver las ramas.");
    scheduleHierarchyFit();
    schedulePendingSource();
    updateProgress(mergeTotalRows(gross.base, net.base));
    return;
  }

  if (state.view === "craft") {
    rows = mergeCraftRows(gross.crafts, net.crafts);
    els.resultList.innerHTML = rows.length
      ? rows.map(craftRowHtml).join("")
      : emptyStateHtml("No hay pasos intermedios.", "La receta usa solo recursos base.");
    updateProgress(rows.map((row) => ({ needed: row.needed, missing: row.missing })));
    return;
  }

  if (state.view === "direct") {
    rows = mergeTotalRows(calculateDirect(false), calculateDirect(true));
  } else {
    rows = mergeTotalRows(gross.base, net.base);
  }

  els.resultList.innerHTML = rows.length
    ? rows.map(resultRowHtml).join("")
    : emptyStateHtml("Nada pendiente.", "Tu inventario cubre este plan.");
  updateProgress(rows);
}

function mergeTotalRows(grossMap, netMap) {
  const rows = new Map();

  for (const item of grossMap.values()) {
    rows.set(item.key, {
      ...item,
      needed: item.qty,
      missing: 0,
    });
  }

  for (const item of netMap.values()) {
    const row = rows.get(item.key) || {
      key: item.key,
      name: item.name,
      slug: item.slug,
      icon: item.icon,
      needed: item.qty,
      missing: 0,
    };
    row.missing = item.qty;
    rows.set(item.key, row);
  }

  return [...rows.values()]
    .map((row) => ({
      ...row,
      have: Math.max(0, row.needed - row.missing),
    }))
    .sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name));
}

function mergeCraftRows(grossMap, netMap) {
  const rows = new Map();

  for (const item of grossMap.values()) {
    rows.set(item.recipe.id, {
      recipe: item.recipe,
      needed: item.requested,
      batches: item.batches,
      produced: item.produced,
      surplus: item.surplus,
      missing: 0,
    });
  }

  for (const item of netMap.values()) {
    const row = rows.get(item.recipe.id) || {
      recipe: item.recipe,
      needed: item.requested,
      batches: item.batches,
      produced: item.produced,
      surplus: item.surplus,
      missing: 0,
    };
    row.missing = item.requested;
    row.netBatches = item.batches;
    row.netProduced = item.produced;
    row.netSurplus = item.surplus;
    rows.set(item.recipe.id, row);
  }

  return [...rows.values()].sort((a, b) => {
    if (a.recipe.kind !== b.recipe.kind) return a.recipe.kind === "construction" ? -1 : 1;
    return b.missing - a.missing || a.recipe.name.localeCompare(b.recipe.name);
  });
}

function resultRowHtml(row) {
  const haveValue = getInventory(row.name);
  const complete = row.missing <= 0 ? " complete" : "";

  return `
    <div class="result-row${complete}" data-inventory-row data-needed="${row.needed}">
      ${imageHtml(row.icon || iconFor(row.name), row.name, "thumb")}
      <div class="item-main">
        <span class="item-title">${escapeHtml(row.name)}</span>
        <span class="item-meta">${escapeHtml(row.slug || "recurso")}</span>
      </div>
      <div class="result-numbers">
        <div class="metric">
          <span>Total</span>
          <strong>${fmt(row.needed)}</strong>
        </div>
        <div class="metric done">
          <span>Cubierto</span>
          <strong data-live-covered>${fmt(row.have)}</strong>
        </div>
        <div class="metric missing">
          <span>Falta</span>
          <strong data-live-missing>${fmt(row.missing)}</strong>
        </div>
      </div>
      <div class="have-control">
        <input class="have-input" data-have="${escapeAttr(row.name)}" type="number" min="0" step="1" value="${fmtInput(haveValue)}" aria-label="Inventario de ${escapeAttr(row.name)}" />
        <button class="small-button" type="button" data-done="${escapeAttr(row.name)}" data-amount="${row.needed}" title="Marcar cubierto" aria-label="Marcar cubierto">OK</button>
      </div>
    </div>
  `;
}

function craftRowHtml(row) {
  const recipe = row.recipe;
  const missing = row.missing || 0;
  const batches = row.netBatches ?? 0;
  const produced = row.netProduced ?? 0;
  const surplus = row.netSurplus ?? 0;
  const haveValue = getInventory(recipe.name);
  const complete = missing <= 0 ? " complete" : "";
  const note = craftNoteText(missing, batches, produced, surplus);

  return `
    <div class="craft-row result-row${complete}" data-inventory-row data-needed="${row.needed}" data-output="${recipe.output}">
      ${imageHtml(recipe.icon, recipe.name, "thumb")}
      <div class="item-main">
        <span class="item-title">${escapeHtml(recipe.name)}</span>
        <span class="craft-note" data-live-craft-note>${escapeHtml(note)}</span>
      </div>
      <div class="result-numbers">
        <div class="metric">
          <span>Total</span>
          <strong>${fmt(row.needed)}</strong>
        </div>
        <div class="metric done">
          <span>Salida</span>
          <strong>${fmt(recipe.output)}</strong>
        </div>
        <div class="metric missing">
          <span>Lotes</span>
          <strong data-live-batches>${fmt(batches)}</strong>
        </div>
      </div>
      <div class="have-control">
        <input class="have-input" data-have="${escapeAttr(recipe.name)}" type="number" min="0" step="1" value="${fmtInput(haveValue)}" aria-label="Inventario de ${escapeAttr(recipe.name)}" />
        <button class="small-button" type="button" data-done="${escapeAttr(recipe.name)}" data-amount="${row.needed}" title="Marcar cubierto" aria-label="Marcar cubierto">OK</button>
      </div>
    </div>
  `;
}

function calculate(useInventory) {
  const direct = new Map();
  const base = new Map();
  const crafts = new Map();
  const available = new Map();

  if (useInventory) {
    for (const [key, qty] of Object.entries(state.inventory)) {
      if (qty > 0) available.set(key, qty);
    }
  }

  for (const target of state.targets) {
    const recipe = indexes.byId.get(target.id);
    if (!recipe) continue;
    const requested = positiveNumber(target.qty, 1);
    const remainingTarget = useInventory ? consumeAvailable(available, recipe.name, requested) : requested;
    if (remainingTarget <= 0) continue;
    const targetBatches = state.batch ? Math.ceil(remainingTarget / recipe.output) : remainingTarget / recipe.output;

    addCraft(crafts, recipe, remainingTarget, targetBatches);

    for (const ingredient of recipe.ingredients) {
      const amount = ingredient.qty * targetBatches;
      addTotal(direct, ingredient, amount);
      needItem(ingredient, amount, [normalizeName(recipe.name)]);
    }
  }

  return { direct, base, crafts };

  function needItem(item, amount, trail) {
    if (amount <= 0) return;

    const remaining = useInventory ? consumeAvailable(available, item.name, amount) : amount;
    if (remaining <= 0) return;

    const recipe = state.expand ? indexes.byName.get(normalizeName(item.name)) : null;
    if (!recipe || trail.includes(normalizeName(recipe.name))) {
      addTotal(base, item, remaining);
      return;
    }

    const batches = state.batch ? Math.ceil(remaining / recipe.output) : remaining / recipe.output;
    const produced = batches * recipe.output;
    const surplus = Math.max(0, produced - remaining);

    addCraft(crafts, recipe, remaining, batches);
    if (useInventory && surplus > 0) {
      addAvailable(available, recipe.name, surplus);
    }

    for (const ingredient of recipe.ingredients) {
      needItem(ingredient, ingredient.qty * batches, [...trail, normalizeName(recipe.name)]);
    }
  }
}

function buildProjectTrees(useInventory) {
  const available = new Map();

  if (useInventory) {
    for (const [key, qty] of Object.entries(state.inventory)) {
      if (qty > 0) available.set(key, qty);
    }
  }

  return state.targets
    .map((target) => {
      const recipe = indexes.byId.get(target.id);
      if (!recipe) return null;

      const requested = positiveNumber(target.qty, 1);
      const have = Math.min(positiveNumber(available.get(normalizeName(recipe.name)), 0), requested);
      if (have > 0) available.set(normalizeName(recipe.name), positiveNumber(available.get(normalizeName(recipe.name)), 0) - have);
      const missing = Math.max(0, requested - have);
      const batches = missing > 0 ? (state.batch ? Math.ceil(missing / recipe.output) : missing / recipe.output) : 0;
      const children =
        missing > 0
          ? recipe.ingredients.map((ingredient) =>
              buildNeedNode(ingredient, ingredient.qty * batches, available, [normalizeName(recipe.name)]),
            )
          : [];

      return {
        type: "target",
        recipe,
        name: recipe.name,
        slug: recipe.slug,
        icon: recipe.icon,
        needed: requested,
        have,
        missing,
        batches,
        output: recipe.output,
        children,
      };
    })
    .filter(Boolean);
}

function buildNeedNode(item, amount, available, trail) {
  const key = normalizeName(item.name);
  const have = Math.min(positiveNumber(available.get(key), 0), amount);
  if (have > 0) available.set(key, positiveNumber(available.get(key), 0) - have);

  const missing = Math.max(0, amount - have);
  const recipe = state.expand && missing > 0 ? indexes.byName.get(key) : null;
  const canExpand = recipe && !trail.includes(normalizeName(recipe.name));
  let children = [];
  let batches = 0;
  let produced = 0;
  let surplus = 0;

  if (canExpand) {
    batches = state.batch ? Math.ceil(missing / recipe.output) : missing / recipe.output;
    produced = batches * recipe.output;
    surplus = Math.max(0, produced - missing);

    if (surplus > 0) addAvailable(available, recipe.name, surplus);

    children = recipe.ingredients.map((ingredient) =>
      buildNeedNode(ingredient, ingredient.qty * batches, available, [...trail, normalizeName(recipe.name)]),
    );
  }

  return {
    type: canExpand ? "craft" : "resource",
    recipe: canExpand ? recipe : null,
    name: item.name,
    slug: item.slug || "",
    icon: item.icon || iconFor(item.name),
    needed: amount,
    have,
    missing,
    batches,
    produced,
    surplus,
    children,
  };
}

function targetTreeHtml(tree) {
  return `
    <section class="target-tree" aria-label="Arbol de ${escapeAttr(tree.name)}">
      <div class="tree-canvas" data-tree-canvas>
        <div class="hierarchy-layout" data-tree-layout>
          ${treeNodeHtml(tree, true)}
        </div>
        <div class="tree-magnifier" data-tree-magnifier aria-hidden="true">
          <div class="tree-magnifier-stage" data-tree-magnifier-stage></div>
        </div>
      </div>
    </section>
  `;
}

function treeNodeHtml(node, isRoot = false) {
  const hasChildren = node.children.length > 0;
  const nodeClass = [
    "hierarchy-node",
    isRoot ? "root" : "",
    hasChildren ? "branch" : "leaf",
    node.missing <= 0 ? "complete" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <div class="${nodeClass}">
      ${treeNodeCardHtml(node, hasChildren, isRoot)}
      ${
        hasChildren
          ? `<div class="hierarchy-children">${node.children.map((child) => treeNodeHtml(child)).join("")}</div>`
          : ""
      }
    </div>
  `;
}

function treeNodeCardHtml(node, hasChildren, isRoot = false) {
  const status = isRoot ? "Objetivo" : node.missing <= 0 ? "Cubierto" : hasChildren ? "Fabricar" : "Recurso";
  const extra = isRoot
    ? `Salida ${fmt(node.output)}`
    : hasChildren
      ? `${fmt(node.batches)} lote(s), produce ${fmt(node.produced)}${node.surplus ? `, sobra ${fmt(node.surplus)}` : ""}`
      : node.slug || "recurso base";
  const quantities = isRoot
    ? [
        { label: "Cantidad", value: node.needed },
        { label: "Lotes", value: node.batches },
      ]
    : [
        { label: "Total", value: node.needed },
        { label: "Tengo", value: node.have, className: "done" },
        { label: "Falta", value: node.missing, className: "missing" },
      ];

  return `
    <button class="node-card hierarchy-card${isRoot ? " target-card" : ""}" type="button" data-source-card data-item-name="${escapeAttr(node.name)}" data-item-slug="${escapeAttr(node.slug || node.recipe?.slug || "")}" data-item-type="${escapeAttr(node.type)}" aria-label="Ver donde se consigue ${escapeAttr(node.name)}" title="Ver donde se consigue">
      <span class="node-status">${escapeHtml(status)}</span>
      ${imageHtml(node.icon, node.name, "thumb")}
      <span class="node-title">${escapeHtml(node.name)}</span>
      <span class="node-subtitle">${escapeHtml(extra)}</span>
      <span class="node-qty-row">
        ${quantities
          .map(
            (quantity) => `
              <span class="node-qty ${quantity.className || ""}">
                <span>${escapeHtml(quantity.label)}</span>
                <strong>${fmt(quantity.value)}</strong>
              </span>
            `,
          )
          .join("")}
      </span>
    </button>
  `;
}

function scheduleHierarchyFit() {
  if (treeFitFrame) cancelAnimationFrame(treeFitFrame);
  treeFitFrame = requestAnimationFrame(() => {
    treeFitFrame = 0;
    fitHierarchyTrees();
  });
}

function fitHierarchyTrees() {
  document.querySelectorAll("[data-tree-canvas]").forEach((canvas) => {
    const layout = canvas.querySelector("[data-tree-layout]");
    if (!layout) return;

    layout.style.zoom = "1";
    const availableWidth = Math.max(1, canvas.clientWidth - 8);
    const requiredWidth = Math.max(1, layout.scrollWidth);
    const scale = Math.min(1, Math.max(MIN_TREE_SCALE, availableWidth / requiredWidth));

    layout.style.zoom = scale.toFixed(3);
    canvas.classList.toggle("is-scrollable", requiredWidth * scale > availableWidth + 4);
    refreshTreeMagnifier(canvas);
  });
}

function refreshTreeMagnifier(canvas) {
  const stage = canvas.querySelector("[data-tree-magnifier-stage]");
  const layout = canvas.querySelector("[data-tree-layout]");
  if (!stage || !layout) return;

  stage.innerHTML = "";

  const clone = layout.cloneNode(true);
  clone.querySelectorAll("button").forEach((button) => {
    button.setAttribute("tabindex", "-1");
    button.setAttribute("aria-hidden", "true");
  });

  const copy = document.createElement("div");
  copy.className = "tree-magnifier-copy";
  copy.style.left = `${layout.offsetLeft}px`;
  copy.style.top = `${layout.offsetTop}px`;
  copy.appendChild(clone);
  stage.appendChild(copy);
}

function updateTreeMagnifier(canvas, event) {
  const magnifier = canvas.querySelector("[data-tree-magnifier]");
  const stage = canvas.querySelector("[data-tree-magnifier-stage]");
  if (!magnifier || !stage) return;

  if (!stage.firstElementChild) refreshTreeMagnifier(canvas);

  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left + canvas.scrollLeft;
  const y = event.clientY - rect.top + canvas.scrollTop;
  const width = magnifier.offsetWidth || 260;
  const height = magnifier.offsetHeight || 180;

  magnifier.classList.add("visible");
  magnifier.style.left = `${x - width / 2}px`;
  magnifier.style.top = `${y - height / 2}px`;
  stage.style.width = `${canvas.scrollWidth}px`;
  stage.style.height = `${canvas.scrollHeight}px`;
  stage.style.transform = `translate(${width / 2 - x * MAGNIFIER_POWER}px, ${height / 2 - y * MAGNIFIER_POWER}px) scale(${MAGNIFIER_POWER})`;
}

function hideTreeMagnifier(canvas) {
  const magnifier = canvas.querySelector("[data-tree-magnifier]");
  if (magnifier) magnifier.classList.remove("visible");
}

function schedulePendingSource() {
  if (!pendingSourceTarget) return;

  requestAnimationFrame(() => {
    const cards = [...document.querySelectorAll("[data-source-card]")];
    const card =
      pendingSourceTarget === "first"
        ? cards[0]
        : cards.find((candidate) => normalizeName(candidate.dataset.itemName || "").includes(pendingSourceTarget));

    pendingSourceTarget = "";
    if (card) openSourceModal(card);
  });
}

function openSourceModal(card) {
  if (!sourceModal) sourceModal = createSourceModal();

  const item = sourceInfoFromCard(card);
  sourceModal.querySelector("[data-source-content]").innerHTML = sourceModalHtml(item);
  sourceModal.classList.add("open");
  document.body.classList.add("modal-open");
  lastSourceTrigger = card;

  requestAnimationFrame(() => {
    sourceModal.querySelector("[data-source-close]")?.focus();
  });
}

function closeSourceModal() {
  if (!sourceModal) return;

  sourceModal.classList.remove("open");
  document.body.classList.remove("modal-open");
  sourceModal.querySelector("[data-source-content]").innerHTML = "";

  if (lastSourceTrigger?.isConnected) lastSourceTrigger.focus();
  lastSourceTrigger = null;
}

function createSourceModal() {
  const modal = document.createElement("div");
  modal.className = "source-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "sourceModalTitle");
  modal.innerHTML = `
    <div class="source-backdrop" data-source-close></div>
    <section class="source-panel">
      <header class="source-head">
        <div>
          <span class="eyebrow">Obtencion</span>
          <h2 id="sourceModalTitle">Donde se consigue</h2>
        </div>
        <button class="icon-button" type="button" data-source-close title="Cerrar" aria-label="Cerrar">x</button>
      </header>
      <div class="source-body" data-source-content></div>
    </section>
  `;

  modal.addEventListener("click", (event) => {
    if (event.target.closest("[data-source-close]")) closeSourceModal();
  });

  document.body.appendChild(modal);
  return modal;
}

function sourceInfoFromCard(card) {
  const name = card.dataset.itemName || card.querySelector(".node-title")?.textContent?.trim() || "";
  const slug = card.dataset.itemSlug || "";
  const recipe = indexes.byName.get(normalizeName(name)) || null;
  const sourceUrl = recipe?.sourceUrl || itemSourceUrl(slug);
  const icon = recipe?.icon || indexes.icons.get(normalizeName(name)) || card.querySelector("img")?.src || "";
  const description = recipe?.description || "";
  const station = stationFromDescription(description);
  const hints = sourceHintsFor(name, slug, recipe, station);

  return { name, slug, recipe, sourceUrl, icon, description, station, hints };
}

function sourceModalHtml(item) {
  const recipe = item.recipe;
  const ingredients = recipe?.ingredients?.length
    ? recipe.ingredients
        .map(
          (ingredient) => `
            <div class="source-ingredient">
              ${imageHtml(ingredient.icon || iconFor(ingredient.name), ingredient.name, "thumb")}
              <span>${escapeHtml(ingredient.name)}</span>
              <strong>x${fmt(ingredient.qty)}</strong>
            </div>
          `,
        )
        .join("")
    : "";

  return `
    <div class="source-hero">
      ${imageHtml(item.icon, item.name, "thumb")}
      <div>
        <strong>${escapeHtml(item.name)}</strong>
        <span>${escapeHtml(item.slug || recipe?.category || "recurso")}</span>
      </div>
    </div>

    <section class="source-section">
      <h3>Como conseguirlo</h3>
      <div class="source-list">
        ${item.hints.map((hint) => `<div class="source-note"><strong>${escapeHtml(hint.title)}</strong><span>${escapeHtml(hint.body)}</span></div>`).join("")}
      </div>
    </section>

    ${
      recipe
        ? `
          <section class="source-section">
            <h3>${recipe.kind === "construction" ? "Construccion" : "Fabricacion"}</h3>
            <div class="source-note">
              <strong>${escapeHtml(item.station || recipe.category || (recipe.kind === "construction" ? "Construccion" : "Receta intermedia"))}</strong>
              <span>${escapeHtml(recipe.description || "Esta entrada existe como receta en el snapshot.")}</span>
            </div>
            ${ingredients ? `<div class="source-ingredients">${ingredients}</div>` : ""}
          </section>
        `
        : `
          <section class="source-section">
            <h3>En este plan</h3>
            <div class="source-note">
              <strong>Recurso base</strong>
              <span>No aparece como receta fabricable en el snapshot, asi que el calculo lo trata como algo que tenes que recolectar, comprar o conseguir en el mundo.</span>
            </div>
          </section>
        `
    }

    <div class="source-actions">
      ${item.sourceUrl ? `<a class="source-link" href="${escapeAttr(item.sourceUrl)}" target="_blank" rel="noreferrer">Abrir ficha Paldb</a>` : ""}
    </div>
  `;
}

function stationFromDescription(description = "") {
  const stations = [...String(description).matchAll(/\|([^|]+)\|/g)].map((match) => match[1].trim()).filter(Boolean);
  return stations[0] || "";
}

function sourceHintsFor(name, slug, recipe, station) {
  const key = normalizeName(`${name} ${slug}`);
  const hints = [];

  if (recipe?.kind === "construction") {
    hints.push({
      title: "Menu de construccion",
      body: `Se arma desde la categoria ${recipe.category || "correspondiente"} cuando tengas los materiales.`,
    });
  } else if (recipe?.kind === "armor") {
    hints.push({
      title: "Armadura fabricable",
      body: station ? `Se fabrica en ${station}.` : "Se fabrica en una mesa o fabrica compatible con armaduras.",
    });
  } else if (recipe?.kind === "weapon") {
    hints.push({
      title: "Arma fabricable",
      body: station ? `Se fabrica en ${station}.` : "Se fabrica en una mesa o fabrica de armas compatible.",
    });
  } else if (recipe?.kind === "pal-gear") {
    hints.push({
      title: "Equipamiento Pal",
      body: station ? `Se fabrica en ${station}.` : "Se fabrica en la Mesa de fabricacion de Equipamiento Pal.",
    });
  } else if (recipe) {
    hints.push({
      title: "Fabricable",
      body: station ? `Se fabrica en ${station}.` : "Se fabrica como material intermedio con la receta del juego.",
    });
  }

  const baseHint = baseResourceHint(key);
  if (baseHint) hints.push(baseHint);

  if (!hints.length) {
    hints.push({
      title: "Fuente no detallada",
      body: "El snapshot no trae ubicacion/drop exacto para este item. Te dejo la ficha Paldb para confirmar fuente, Pals o zona.",
    });
  }

  if (!recipe && !baseHint) {
    hints.push({
      title: "Tip rapido",
      body: "Si no aparece como fabricable, tratala como busqueda de mundo: nodos, drops de Pals, comerciantes o cofres segun el item.",
    });
  }

  return hints;
}

function baseResourceHint(key) {
  const rules = [
    [/madera|wood/, "Recoleccion", "Se consigue talando arboles o con estaciones/base dedicadas a madera."],
    [/piedra|stone/, "Recoleccion", "Se consigue picando rocas o con estaciones/base dedicadas a piedra."],
    [/mineral de metal|ore|copper ore|iron ore/, "Nodos de mineral", "Buscala en vetas de mineral del mapa y con Pals mineros en la base."],
    [/carbon|coal/, "Nodos de carbon", "Se consigue en nodos de carbon; conviene marcar zonas con varias vetas."],
    [/azufre|sulfur/, "Nodos de azufre", "Se consigue en nodos de azufre, sobre todo en zonas de calor/volcanicas y cuevas."],
    [/cuarzo|quartz|hexocuarzo|hexolite/, "Nodos especiales", "Se obtiene de nodos de cristal/cuarzo del mapa; revisa la ficha si necesitas la zona exacta."],
    [/cromita|chromite/, "Nodos especiales", "Recurso de mapa avanzado. Revisá cuevas/zonas de alto nivel y la ficha para la ubicacion fina."],
    [/petroleo|oil|crude/, "Petroleo", "Se consigue con nodos/extractores de petroleo o fuentes avanzadas relacionadas."],
    [/aceite de pal|pal oil/, "Drops de Pals", "Suele conseguirse de Pals concretos y, segun progreso, por compra o rutas de farmeo."],
    [/organo igneo|flame organ/, "Drops de Pals", "Lo dan Pals de fuego; tambien puede aparecer en comerciantes segun partida."],
    [/organo electrico|electric organ/, "Drops de Pals", "Lo dan Pals electricos; tambien puede aparecer en comerciantes segun partida."],
    [/organo gelido|ice organ/, "Drops de Pals", "Lo dan Pals de hielo; tambien puede aparecer en comerciantes segun partida."],
    [/veneno|venom|poison|organo venenoso/, "Drops de Pals", "Lo dan Pals de veneno/oscuridad segun el item; confirma en ficha si queres el Pal exacto."],
    [/hueso|bone|cuero|leather|lana|wool|fluidos? de pal|pal fluid/, "Drops de Pals", "Se consigue como drop de Pals especificos o por compra segun el material."],
    [/nucleo de la civilizacion antigua|ancient civilization core/, "Jefes y actividades antiguas", "Material raro ligado a contenido de civilizacion antigua, jefes o actividades de alto nivel."],
  ];

  const rule = rules.find(([pattern]) => pattern.test(key));
  return rule ? { title: rule[1], body: rule[2] } : null;
}

function itemSourceUrl(slug) {
  if (!slug) return "";
  const base = data.meta?.sourceUrl || "https://paldb.cc/mx/";
  return `${base}${encodeURIComponent(slug)}`;
}

function calculateDirect(useInventory) {
  const direct = new Map();
  const available = new Map();

  if (useInventory) {
    for (const [key, qty] of Object.entries(state.inventory)) {
      if (qty > 0) available.set(key, qty);
    }
  }

  for (const target of state.targets) {
    const recipe = indexes.byId.get(target.id);
    if (!recipe) continue;
    const requested = positiveNumber(target.qty, 1);
    const remainingTarget = useInventory ? consumeAvailable(available, recipe.name, requested) : requested;
    if (remainingTarget <= 0) continue;
    const targetBatches = state.batch ? Math.ceil(remainingTarget / recipe.output) : remainingTarget / recipe.output;

    for (const ingredient of recipe.ingredients) {
      const amount = ingredient.qty * targetBatches;
      const remaining = useInventory ? consumeAvailable(available, ingredient.name, amount) : amount;
      if (remaining > 0) addTotal(direct, ingredient, remaining);
    }
  }

  return direct;
}

function addTotal(map, item, qty) {
  const key = normalizeName(item.name);
  const current = map.get(key) || {
    key,
    name: item.name,
    slug: item.slug || "",
    icon: item.icon || iconFor(item.name),
    qty: 0,
  };
  current.qty += qty;
  if (!current.icon) current.icon = item.icon || iconFor(item.name);
  if (!current.slug && item.slug) current.slug = item.slug;
  map.set(key, current);
}

function addCraft(map, recipe, requested, batches) {
  const current = map.get(recipe.id) || {
    recipe,
    requested: 0,
    batches: 0,
    produced: 0,
    surplus: 0,
  };
  current.requested += requested;
  current.batches += batches;
  current.produced += batches * recipe.output;
  current.surplus = Math.max(0, current.produced - current.requested);
  map.set(recipe.id, current);
}

function consumeAvailable(map, name, amount) {
  const key = normalizeName(name);
  const have = positiveNumber(map.get(key), 0);
  const used = Math.min(have, amount);
  if (used > 0) map.set(key, have - used);
  return amount - used;
}

function addAvailable(map, name, amount) {
  const key = normalizeName(name);
  map.set(key, positiveNumber(map.get(key), 0) + amount);
}

function updateProgress(rows) {
  const total = rows.reduce((sum, row) => sum + positiveNumber(row.needed, 0), 0);
  const missing = rows.reduce((sum, row) => sum + positiveNumber(row.missing, 0), 0);
  const done = Math.max(0, total - missing);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  els.progressText.textContent = `${pct}%`;
  els.missingText.textContent = total > 0 ? `${fmt(missing)} pendiente` : "Sin objetivos";
  els.progressBar.style.width = `${pct}%`;
}

function updateProgressPreview() {
  if (!state.targets.length) {
    updateProgress([]);
    return;
  }

  if (state.view === "craft") {
    const gross = calculate(false);
    const net = calculate(true);
    updateProgress(mergeCraftRows(gross.crafts, net.crafts).map((row) => ({ needed: row.needed, missing: row.missing })));
    return;
  }

  if (state.view === "direct") {
    updateProgress(mergeTotalRows(calculateDirect(false), calculateDirect(true)));
    return;
  }

  const gross = calculate(false);
  const net = calculate(true);
  updateProgress(mergeTotalRows(gross.base, net.base));
}

function craftNoteText(missing, batches, produced, surplus) {
  if (missing <= 0) return "Cubierto - no hace falta fabricarlo.";
  return `Falta ${fmt(missing)} - ${fmt(batches)} lote(s) - produce ${fmt(produced)}${surplus ? ` - sobra ${fmt(surplus)}` : ""}`;
}

function updateInventoryRowPreview(input) {
  const row = input.closest("[data-inventory-row]");
  if (!row) return;

  const needed = positiveNumber(row.dataset.needed, 0);
  const have = positiveNumber(input.value, 0);
  const covered = Math.min(needed, have);
  const missing = Math.max(0, needed - have);

  row.classList.toggle("complete", missing <= 0 && needed > 0);

  const coveredEl = row.querySelector("[data-live-covered]");
  const missingEl = row.querySelector("[data-live-missing]");
  if (coveredEl) coveredEl.textContent = fmt(covered);
  if (missingEl) missingEl.textContent = fmt(missing);

  const output = positiveNumber(row.dataset.output, 1);
  const batches = missing > 0 ? (state.batch ? Math.ceil(missing / output) : missing / output) : 0;
  const produced = batches * output;
  const surplus = Math.max(0, produced - missing);
  const craftNote = row.querySelector("[data-live-craft-note]");
  const batchesEl = row.querySelector("[data-live-batches]");

  if (craftNote) {
    craftNote.textContent = craftNoteText(missing, batches, produced, surplus);
  }
  if (batchesEl) batchesEl.textContent = fmt(batches);
}

function renderDetails() {
  const recipe = indexes.byId.get(state.selectedId);
  const readyHtml = readyCraftsHtml();

  if (!recipe) {
    els.detailTitle.textContent = "Sin seleccion";
    els.detailBody.innerHTML = `
      ${readyHtml}
      ${emptyStateHtml("Selecciona una receta.", "El detalle aparece aca.")}
    `;
    return;
  }

  els.detailTitle.textContent = recipe.name;
  const tags = [
    recipeKindLabel(recipe.kind),
    recipe.category,
    recipe.level ? `Lv. ${recipe.level}` : "",
    recipe.output > 1 ? `Salida ${fmt(recipe.output)}` : "",
  ].filter(Boolean);

  els.detailBody.innerHTML = `
    ${readyHtml}
    <div class="detail-hero">
      ${imageHtml(recipe.icon, recipe.name, "thumb")}
      <div>
        <span class="item-title">${escapeHtml(recipe.name)}</span>
        <div class="item-meta">${tags.map((tag) => `<span class="pill">${escapeHtml(tag)}</span>`).join(" ")}</div>
      </div>
    </div>
    ${recipe.description ? `<p class="detail-description">${escapeHtml(recipe.description)}</p>` : ""}
    <div class="ingredient-list">
      ${recipe.ingredients.map(ingredientHtml).join("")}
    </div>
  `;
}

function readyCraftsHtml() {
  const ready = buildReadyCrafts();
  const more = Math.max(0, ready.length - 6);
  const visible = ready.slice(0, 6);

  return `
    <section class="ready-panel" aria-label="Listo para fabricar">
      <div class="ready-head">
        <div>
          <span class="eyebrow">Ahora</span>
          <h3>Listo para fabricar</h3>
        </div>
        <span class="pill">${fmt(ready.length)}</span>
      </div>
      ${
        visible.length
          ? `<div class="ready-list">${visible.map(readyCraftHtml).join("")}</div>${more ? `<p class="ready-more">+${fmt(more)} mas listos.</p>` : ""}`
          : `<p class="ready-empty">Carga recursos o completa pasos previos para ver que podes fabricar ya.</p>`
      }
    </section>
  `;
}

function buildReadyCrafts() {
  if (!state.targets.length || !Object.keys(state.inventory).length) return [];

  const net = calculate(true);
  const available = new Map(Object.entries(state.inventory).filter(([, qty]) => positiveNumber(qty, 0) > 0));
  const ready = [];

  for (const item of net.crafts.values()) {
    const recipe = item.recipe;
    const batches = state.batch ? Math.ceil(item.requested / recipe.output) : item.requested / recipe.output;
    const ingredients = recipe.ingredients.map((ingredient) => {
      const needed = ingredient.qty * batches;
      const have = positiveNumber(available.get(normalizeName(ingredient.name)), 0);
      return { ...ingredient, needed, have };
    });

    if (ingredients.every((ingredient) => ingredient.have >= ingredient.needed)) {
      ready.push({
        recipe,
        requested: item.requested,
        batches,
        produced: batches * recipe.output,
        ingredients,
      });
    }
  }

  return ready;
}

function readyCraftHtml(item) {
  const recipe = item.recipe;
  const ingredientText = item.ingredients
    .slice(0, 3)
    .map((ingredient) => `${ingredient.name} x${fmt(ingredient.needed)}`)
    .join(" - ");
  const extra = item.ingredients.length > 3 ? ` - +${item.ingredients.length - 3}` : "";

  return `
    <div class="ready-row">
      ${imageHtml(recipe.icon, recipe.name, "thumb")}
      <div class="ready-main">
        <strong>${escapeHtml(recipe.name)}</strong>
        <span>${fmt(item.batches)} lote(s) - produce ${fmt(item.produced)}</span>
        <small>${escapeHtml(ingredientText + extra)}</small>
      </div>
      <button class="small-button" type="button" data-ready-done="${escapeAttr(recipe.name)}" data-amount="${escapeAttr(item.requested)}" data-produced="${escapeAttr(item.produced)}" title="Marcar hecho" aria-label="Marcar hecho ${escapeAttr(recipe.name)}">OK</button>
    </div>
  `;
}

function ingredientHtml(ingredient) {
  return `
    <div class="ingredient-row">
      ${imageHtml(ingredient.icon || iconFor(ingredient.name), ingredient.name, "thumb")}
      <span class="item-title">${escapeHtml(ingredient.name)}</span>
      <span class="pill">x${fmt(ingredient.qty)}</span>
    </div>
  `;
}

function selectRecipe(id) {
  state.selectedId = id;
  renderRecipeList();
  renderDetails();
}

function addTarget(id) {
  const recipe = indexes.byId.get(id);
  if (!recipe) return;
  const existing = state.targets.find((target) => target.id === id);
  if (existing) existing.qty += 1;
  else state.targets.push({ id, qty: 1 });
  state.selectedId = id;
  saveProject();
  renderRecipeList();
  renderTargetsAndResults();
  renderDetails();
}

function setInventory(name, qty) {
  const key = normalizeName(name);
  if (qty > 0) state.inventory[key] = qty;
  else delete state.inventory[key];
}

function getInventory(name) {
  return positiveNumber(state.inventory[normalizeName(name)], 0);
}

function addInventory(name, qty) {
  const amount = positiveNumber(qty, 0);
  if (amount <= 0) return;
  setInventory(name, getInventory(name) + amount);
}

function markReadyCraftDone(name, requested, produced) {
  const amount = positiveNumber(requested, 0);
  if (amount <= 0) return;

  consumeCraftIngredients(name, amount);
  addInventory(name, positiveNumber(produced, 0) || amount);
}

function consumeCraftIngredients(name, requested) {
  const recipe = indexes.byName.get(normalizeName(name));
  const amount = positiveNumber(requested, 0);
  if (!recipe || amount <= 0) return;

  const batches = state.batch ? Math.ceil(amount / recipe.output) : amount / recipe.output;
  const costs = recipe.ingredients.map((ingredient) => ({
    ingredient,
    qty: ingredient.qty * batches,
  }));

  if (!costs.every((cost) => getInventory(cost.ingredient.name) >= cost.qty)) return;

  for (const cost of costs) {
    setInventory(cost.ingredient.name, getInventory(cost.ingredient.name) - cost.qty);
  }
}

function iconFor(name) {
  const recipe = indexes.byName.get(normalizeName(name));
  return indexes.icons.get(normalizeName(name)) || recipe?.icon || "";
}

function restoreProject() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    if (Array.isArray(saved.targets)) {
      state.targets = saved.targets
        .filter((target) => indexes.byId.has(target.id))
        .map((target) => ({ id: target.id, qty: Math.max(1, Math.floor(positiveNumber(target.qty, 1))) }));
    }
    if (saved.inventory && typeof saved.inventory === "object") {
      state.inventory = Object.fromEntries(
        Object.entries(saved.inventory)
          .map(([key, qty]) => [normalizeName(key), positiveNumber(qty, 0)])
          .filter(([, qty]) => qty > 0),
      );
    }
    if (typeof saved.view === "string" && VALID_VIEWS.has(saved.view)) state.view = saved.view;
    if (typeof saved.expand === "boolean") state.expand = saved.expand;
    if (typeof saved.batch === "boolean") state.batch = saved.batch;
  } catch {
    state.targets = [];
    state.inventory = {};
  }
}

function applyHashAction() {
  const hash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
  const params = new URLSearchParams(hash);
  const addId = params.get("add");
  pendingSourceTarget = normalizeName(params.get("source") || "");

  if (!addId || !indexes.byId.has(addId)) return;

  if (!state.targets.some((target) => target.id === addId)) {
    state.targets.push({ id: addId, qty: 1 });
  }
  state.selectedId = addId;
  state.view = "tree";
  saveProject();
}

function saveProject() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      targets: state.targets,
      inventory: state.inventory,
      view: state.view,
      expand: state.expand,
      batch: state.batch,
    }),
  );
}

function exportProject() {
  const payload = {
    exportedAt: new Date().toISOString(),
    meta: data.meta,
    targets: state.targets,
    inventory: state.inventory,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "palworld-constructor-project.json";
  anchor.click();
  URL.revokeObjectURL(url);
}

function clearInventory() {
  if (!Object.keys(state.inventory).length) return;

  const ok = window.confirm("Limpiar recursos marcados como tengo? Los objetivos quedan igual.");
  if (!ok) return;

  state.inventory = {};
  saveProject();
  renderTargetsAndResults();
}

function importFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.addEventListener("load", () => {
    try {
      const imported = JSON.parse(String(reader.result || "{}"));

      if (Array.isArray(imported.recipes)) {
        data = { meta: imported.meta || { snapshot: "custom" }, recipes: imported.recipes };
        recipes = sanitizeRecipes(data.recipes);
        indexes = buildIndexes(recipes);
        localStorage.setItem(CUSTOM_DATA_KEY, JSON.stringify(data));
        state.targets = state.targets.filter((target) => indexes.byId.has(target.id));
        if (!indexes.byId.has(state.selectedId)) state.selectedId = recipes[0]?.id || "";
      }

      if (Array.isArray(imported.targets)) {
        state.targets = imported.targets
          .filter((target) => indexes.byId.has(target.id))
          .map((target) => ({ id: target.id, qty: Math.max(1, Math.floor(positiveNumber(target.qty, 1))) }));
      }

      if (imported.inventory && typeof imported.inventory === "object") {
        state.inventory = Object.fromEntries(
          Object.entries(imported.inventory)
            .map(([key, qty]) => [normalizeName(key), positiveNumber(qty, 0)])
            .filter(([, qty]) => qty > 0),
        );
      }

      saveProject();
      renderAll();
    } catch {
      window.alert("No pude importar ese JSON.");
    } finally {
      event.target.value = "";
    }
  });
  reader.readAsText(file);
}

function loadCustomData() {
  try {
    const custom = JSON.parse(localStorage.getItem(CUSTOM_DATA_KEY) || "null");
    if (custom && Array.isArray(custom.recipes)) return custom;
  } catch {
    return null;
  }
  return null;
}

function imageHtml(src, alt, className) {
  if (!src) {
    return `<span class="${className} thumb-fallback" aria-hidden="true"></span>`;
  }
  return `<span class="${className} image-frame"><img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" loading="lazy" onerror="this.parentElement.classList.add('broken'); this.remove();" /></span>`;
}

function emptyStateHtml(title, body) {
  return `
    <div class="empty-state">
      <strong>${escapeHtml(title)}</strong>
      <span>${escapeHtml(body)}</span>
    </div>
  `;
}

function normalizeName(value = "") {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function fmt(value) {
  const number = positiveNumber(value, 0);
  if (Math.abs(number - Math.round(number)) < 0.000001) return String(Math.round(number));
  return String(Math.round(number * 100) / 100);
}

function fmtInput(value) {
  return value ? fmt(value) : "";
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttr(value = "") {
  return escapeHtml(value).replace(/`/g, "&#096;");
}
