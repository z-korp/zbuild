// Run on a disposable project with Render studio open and a completed image.
// This verifies developing the same accumulation, not a new trace or a CSS filter.
export async function verifyExposureAdjustment() {
  const dialog = document.querySelector("#render-test-dialog");
  if (dialog?.querySelector("[data-backend]").dataset.status !== "rendered")
    throw new Error("Finish a render before running the exposure regression check.");
  const exposure = dialog.querySelector("[data-exposure]");
  const image = dialog.querySelector("img");
  const originalExposure = exposure.value;
  const project = localStorage.getItem("zbuild.project.v1");
  async function change(ev) {
    exposure.value = String(ev);
    await exposure.onchange();
    await image.decode();
    if (dialog.querySelector(".render-test-status").textContent.includes("could not update"))
      throw new Error("The exposure adjustment failed.");
    return image.src;
  }
  async function report() {
    let blob;
    const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
    try {
      URL.createObjectURL = (value) => { blob = value; return create(value); };
      HTMLAnchorElement.prototype.click = () => {};
      dialog.querySelector("[data-report]").click();
    } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
    return JSON.parse(await blob.text());
  }
  try {
    const before = await change(0), initial = await report();
    const after = await change(3), updated = await report();
    if (before === after) throw new Error("The image did not change with exposure.");
    if (initial.id !== updated.id || JSON.stringify(initial.results) !== JSON.stringify(updated.results))
      throw new Error("Exposure started a different render or changed its sampling/timing record.");
    if (updated.settings.camera.exposureCompensation !== 3 || !updated.exposureAdjustedAt)
      throw new Error("The exported settings do not describe the updated image.");
    if (await change(0) !== before)
      throw new Error("Changing exposure back did not reproduce the same accumulation.");
    if (localStorage.getItem("zbuild.project.v1") !== project)
      throw new Error("Adjusting exposure modified the saved project.");
    return { changedImage: true, sameAccumulation: true, reversible: true, matchingExport: true, unchangedProject: true };
  } finally { if (dialog.isConnected) await change(Number(originalExposure)); }
}
