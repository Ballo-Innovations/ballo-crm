// pdfjs-dist ships no types for its worker entry. pdf.ts only loads it so pdfjs finds the worker
// on `globalThis.pdfjsWorker` instead of importing it from a path at run time.
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
