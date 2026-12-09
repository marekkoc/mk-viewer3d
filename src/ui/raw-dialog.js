// Dialog for a headerless .raw image: size X, Y, Z, data type, byte order, voxel size, header bytes.
//
//   const params = await askRawParams("image.raw", 16777216);   // null if cancelled
//   // -> { dims: [256, 256, 256], dtype: "uint8", littleEndian: true, spacing: [1, 1, 1], offset: 0 }
//
// The fields start from the last accepted values if they fit the file size, otherwise from a
// guess: the first data type for which the file is a cube (256^3 uint8, 128^3 int16, ...).
// "Load" is enabled only when X * Y * Z * bytes per voxel + header bytes = file size.
//
// Created: 2026.12.09
// Updated: 2026.12.09

import { DTYPES, bytesPerVoxel } from "../io/raw-reader.js";

let last = null;  // last accepted parameters

const expected = p => p.dims[0] * p.dims[1] * p.dims[2] * bytesPerVoxel(p.dtype) + p.offset;

function guess(size) {
  if (last && expected(last) === size) return last;
  for (const dtype of ["uint8", "int16", "float32", "float64"]) {
    const n = size / bytesPerVoxel(dtype);
    const side = Math.round(Math.cbrt(n));
    if (side ** 3 === n) return { dims: [side, side, side], dtype, littleEndian: true, spacing: [1, 1, 1], offset: 0 };
  }
  return { dims: [size, 1, 1], dtype: "uint8", littleEndian: true, spacing: [1, 1, 1], offset: 0 };
}

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

const num = (value, props = {}) => el("input", { type: "number", value, required: true, ...props });

export function askRawParams(name, size) {
  const p = guess(size);
  const dims = p.dims.map(d => num(d, { min: 1, step: 1 }));
  const spacing = p.spacing.map(s => num(s, { min: 0, step: "any" }));
  const dtype = el("select", {}, ...Object.keys(DTYPES).map(t => el("option", { value: t, textContent: t, selected: t === p.dtype })));
  const order = el("select", {},
    el("option", { value: "little", textContent: "little endian", selected: p.littleEndian }),
    el("option", { value: "big", textContent: "big endian", selected: !p.littleEndian }));
  const offset = num(p.offset, { min: 0, step: 1 });
  const check = el("p", { className: "raw-check" });
  const ok = el("button", { type: "submit", value: "ok", textContent: "Load" });
  const cancel = el("button", { type: "button", textContent: "Cancel" });

  const row = (label, ...inputs) => el("label", { className: "raw-row" }, el("span", { textContent: label }), ...inputs);
  const form = el("form", { method: "dialog" },
    el("h3", { textContent: name }),
    el("p", { className: "raw-size", textContent: `file size: ${size.toLocaleString("en")} bytes` }),
    row("size X Y Z", ...dims),
    row("data type", dtype),
    row("byte order", order),
    row("voxel X Y Z (mm)", ...spacing),
    row("header bytes", offset),
    check,
    el("div", { className: "raw-buttons" }, cancel, ok));
  const dialog = el("dialog", { className: "raw-dialog" }, form);

  const read = () => ({
    dims: dims.map(i => Math.round(Number(i.value))),
    dtype: dtype.value,
    littleEndian: order.value === "little",
    spacing: spacing.map(i => Number(i.value)),
    offset: Math.round(Number(offset.value)),
  });
  const validate = () => {
    const v = read();
    const need = expected(v);
    const good = need === size && v.dims.every(d => d >= 1) && v.spacing.every(s => s > 0) && v.offset >= 0;
    check.textContent = need === size ? "size matches the file" : `expected ${need.toLocaleString("en")} bytes, file has ${size.toLocaleString("en")}`;
    check.classList.toggle("bad", !good);
    ok.disabled = !good;
  };
  form.oninput = validate;
  validate();

  document.body.append(dialog);
  return new Promise(resolve => {
    cancel.onclick = () => dialog.close("");
    dialog.onclose = () => {
      const result = dialog.returnValue === "ok" ? read() : null;
      if (result) last = result;
      dialog.remove();
      resolve(result);
    };
    dialog.showModal();
  });
}
