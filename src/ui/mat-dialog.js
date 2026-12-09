// Dialog: choose one variable of a .mat file with several numeric arrays.
//
//   const v = await askMatVariable("data.mat", vars);   // vars from readMat(); null if cancelled
//
// Uses the look of the .raw dialog (CSS classes raw-dialog, raw-row, raw-buttons in index.html).
//
// Created: 2026.12.09
// Updated: 2026.12.09

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

export function askMatVariable(name, vars) {
  const select = el("select", { size: Math.min(8, vars.length) },
    ...vars.map((v, i) => el("option", { value: i, textContent: `${v.name}  ${v.dims.join(" x ")}  ${v.className}`, selected: i === 0 })));
  const ok = el("button", { type: "submit", value: "ok", textContent: "Load" });
  const cancel = el("button", { type: "button", textContent: "Cancel" });
  const form = el("form", { method: "dialog" },
    el("h3", { textContent: name }),
    el("p", { className: "raw-size", textContent: "choose a variable" }),
    el("div", { className: "raw-row" }, select),
    el("div", { className: "raw-buttons" }, cancel, ok));
  const dialog = el("dialog", { className: "raw-dialog" }, form);
  select.ondblclick = () => dialog.close("ok");

  document.body.append(dialog);
  return new Promise(resolve => {
    cancel.onclick = () => dialog.close("");
    dialog.onclose = () => {
      const result = dialog.returnValue === "ok" ? vars[Number(select.value)] : null;
      dialog.remove();
      resolve(result);
    };
    dialog.showModal();
  });
}
