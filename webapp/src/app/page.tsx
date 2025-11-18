"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type {
  PDFDocumentProxy,
  PDFPageProxy,
} from "pdfjs-dist/types/src/display/api";

type Category = {
  id: string;
  title: string;
  summary: string;
  idealFor: string[];
};

type Status =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; pages: number }
  | { kind: "rendering"; currentPage: number; totalPages: number }
  | { kind: "done" }
  | { kind: "error"; message: string };

const categories: Category[] = [
  {
    id: "pdf-page-reveal",
    title: "Document Page Reveal",
    summary:
      "Turns each PDF page into a clean frame and stitches the sequence into a share-ready video.",
    idealFor: [
      "Pitch decks",
      "Curriculum overviews",
      "Compliance walkthroughs",
    ],
  },
  {
    id: "narrated-slideshow",
    title: "Narrated Slideshow",
    summary:
      "Pairs page-by-page visuals with optional voiceover or music to keep viewers engaged.",
    idealFor: ["Product explainers", "Knowledge base updates", "Onboarding"],
  },
  {
    id: "animated-handbook",
    title: "Animated Handbook",
    summary:
      "Adds subtle transitions between PDF spreads for a polished, broadcast-style finish.",
    idealFor: ["Employee handbooks", "Investor reports", "Whitepapers"],
  },
];

let pdfjsLibPromise: Promise<typeof import("pdfjs-dist")> | null = null;

async function getPdfJsLib() {
  if (typeof window === "undefined") {
    throw new Error("PDF.js is only available in the browser.");
  }

  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import("pdfjs-dist");
  }

  const lib = await pdfjsLibPromise;
  const workerUrl = `https://unpkg.com/pdfjs-dist@${lib.version}/build/pdf.worker.min.mjs`;

  if (lib.GlobalWorkerOptions.workerSrc !== workerUrl) {
    lib.GlobalWorkerOptions.workerSrc = workerUrl;
  }

  return lib;
}

async function wait(ms: number) {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export default function Home() {
  useEffect(() => {
    void getPdfJsLib().catch(() => {});
  }, []);

  const [activeCategory, setActiveCategory] = useState<Category>(
    () => categories[0],
  );
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [pageDuration, setPageDuration] = useState(2);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [fileName, setFileName] = useState<string>("");

  const totalPages = useMemo(() => {
    if (status.kind === "ready") {
      return status.pages;
    }
    if (status.kind === "rendering") {
      return status.totalPages;
    }
    return 0;
  }, [status]);

  const handleFile = useCallback(async (file: File) => {
    setStatus({ kind: "loading" });
    setVideoUrl(null);

    try {
      const pdfjs = await getPdfJsLib();
      const buffer = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: buffer }).promise;
      setPdf(doc);
      setFileName(file.name);
      setStatus({ kind: "ready", pages: doc.numPages });
    } catch (error) {
      console.error("Failed to load PDF", error);
      setStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to open the PDF. Try another file.",
      });
    }
  }, []);

  const onFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) {
        return;
      }
      await handleFile(file);
    },
    [handleFile],
  );

  const pickCategory = useCallback((category: Category) => {
    setActiveCategory(category);
  }, []);

  const generateVideo = useCallback(async () => {
    if (!pdf) {
      setStatus({
        kind: "error",
        message: "Add a PDF before creating the video.",
      });
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      setStatus({
        kind: "error",
        message: "Canvas not ready. Reload and try again.",
      });
      return;
    }

    const context = canvas.getContext("2d");
    if (!context) {
      setStatus({
        kind: "error",
        message: "Video renderer unavailable in this browser.",
      });
      return;
    }

    if (typeof window !== "undefined" && typeof MediaRecorder === "undefined") {
      setStatus({
        kind: "error",
        message:
          "MediaRecorder is not supported in this browser. Try Chrome or Edge.",
      });
      return;
    }

    const outputWidth = 1280;
    const outputHeight = 720;
    canvas.width = outputWidth;
    canvas.height = outputHeight;

    const stream = canvas.captureStream(30);
    const chunks: BlobPart[] = [];
    let recorder: MediaRecorder;

    try {
      recorder = new MediaRecorder(stream, {
        mimeType: "video/webm;codecs=vp9",
        videoBitsPerSecond: 4_000_000,
      });
    } catch {
      recorder = new MediaRecorder(stream);
    }

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    const completion = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });

    recorder.start();
    setStatus({
      kind: "rendering",
      currentPage: 0,
      totalPages: pdf.numPages,
    });

    const scratchCanvas = document.createElement("canvas");
    const scratchContext = scratchCanvas.getContext("2d");
    let encounteredError = false;

    if (!scratchContext) {
      recorder.stop();
      setStatus({
        kind: "error",
        message: "Rendering context unavailable.",
      });
      return;
    }

    try {
      for (let i = 1; i <= pdf.numPages; i += 1) {
        const page: PDFPageProxy = await pdf.getPage(i);
        const baseViewport = page.getViewport({ scale: 1 });
        const scale =
          Math.min(
            outputWidth / baseViewport.width,
            outputHeight / baseViewport.height,
          ) * 1.5;
        const viewport = page.getViewport({ scale });

        scratchCanvas.width = viewport.width;
        scratchCanvas.height = viewport.height;
        scratchContext.clearRect(0, 0, viewport.width, viewport.height);

        await page.render({
          canvasContext: scratchContext,
          viewport,
          canvas: scratchCanvas as HTMLCanvasElement,
        }).promise;

        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, outputWidth, outputHeight);

        const fittedScale = Math.min(
          outputWidth / scratchCanvas.width,
          outputHeight / scratchCanvas.height,
        );
        const drawWidth = scratchCanvas.width * fittedScale;
        const drawHeight = scratchCanvas.height * fittedScale;
        const drawX = (outputWidth - drawWidth) / 2;
        const drawY = (outputHeight - drawHeight) / 2;

        context.drawImage(
          scratchCanvas,
          drawX,
          drawY,
          drawWidth,
          drawHeight,
        );

        setStatus({
          kind: "rendering",
          currentPage: i,
          totalPages: pdf.numPages,
        });

        await wait(pageDuration * 1000);
      }
    } catch (error) {
      encounteredError = true;
      console.error("Video generation failed", error);
      setStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to render the PDF into a video.",
      });
    } finally {
      recorder.stop();
    }

    await completion;

    if (encounteredError) {
      return;
    }

    if (chunks.length === 0) {
      setStatus({
        kind: "error",
        message: "No video frames were recorded.",
      });
      return;
    }

    const blob = new Blob(chunks, { type: "video/webm" });
    const url = URL.createObjectURL(blob);
    setVideoUrl(url);
    setStatus({ kind: "done" });
  }, [pageDuration, pdf]);

  const statusMessage = useMemo(() => {
    switch (status.kind) {
      case "idle":
        return "Attach a PDF to get started.";
      case "loading":
        return "Reading PDF...";
      case "ready":
        return `PDF ready: ${status.pages} page${
          status.pages > 1 ? "s" : ""
        }.`;
      case "rendering":
        return `Rendering page ${status.currentPage} of ${status.totalPages}...`;
      case "done":
        return "Video ready. Download or preview below.";
      case "error":
        return status.message;
      default:
        return "";
    }
  }, [status]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-zinc-900 via-zinc-950 to-black text-zinc-50">
      <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-10 px-6 py-16">
        <header className="flex flex-col gap-4">
          <p className="text-xs uppercase tracking-[0.4em] text-zinc-400">
            Document Motion Studio
          </p>
          <h1 className="text-pretty text-4xl font-semibold leading-tight sm:text-5xl">
            Document Page Reveal is the category you need to attach a PDF and
            turn it into a page-by-page video.
          </h1>
          <p className="max-w-3xl text-lg leading-relaxed text-zinc-300">
            Upload your PDF, choose your experience, and we&apos;ll render every
            page into a smooth, presentation-ready clip. Perfect for explaining
            dense documents without losing your audience.
          </p>
        </header>

        <section className="grid gap-4 md:grid-cols-[1.2fr_1fr]">
          <div className="flex flex-col gap-6 rounded-3xl border border-white/10 bg-white/5 p-6 backdrop-blur">
            <div className="flex flex-col gap-4">
              <label
                htmlFor="pdf-upload"
                className="block text-sm font-medium text-zinc-200"
              >
                Drop your PDF
              </label>
              <input
                id="pdf-upload"
                type="file"
                accept="application/pdf"
                onChange={onFileChange}
                className="w-full rounded-xl border border-dashed border-zinc-500/60 bg-black/20 px-4 py-3 text-sm text-zinc-100 file:mr-4 file:rounded-lg file:border-0 file:bg-zinc-100 file:px-4 file:py-2 file:text-sm file:font-medium file:text-zinc-900 hover:border-zinc-300/70"
              />
              {fileName ? (
                <span className="text-sm text-zinc-400">{fileName}</span>
              ) : null}
            </div>

            <div className="flex flex-col gap-3">
              <label
                htmlFor="page-duration"
                className="block text-sm font-medium text-zinc-200"
              >
                Seconds per page
              </label>
              <input
                id="page-duration"
                type="number"
                min={1}
                max={10}
                value={pageDuration}
                onChange={(event) =>
                  setPageDuration(() => {
                    const next = Number(event.target.value);
                    if (Number.isNaN(next)) {
                      return 1;
                    }
                    return Math.min(10, Math.max(1, Math.round(next)));
                  })
                }
                className="w-40 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm outline-none ring-2 ring-transparent focus:ring-zinc-300/60"
              />
            </div>

            <button
              type="button"
              onClick={generateVideo}
              className="inline-flex items-center justify-center rounded-xl bg-zinc-50 px-6 py-3 text-sm font-semibold text-zinc-900 transition hover:bg-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:bg-white/30 disabled:text-zinc-500"
              disabled={
                status.kind === "loading" ||
                status.kind === "rendering" ||
                !pdf
              }
            >
              {status.kind === "rendering" ? "Rendering..." : "Create video"}
            </button>

            <p
              className={`text-sm ${
                status.kind === "error" ? "text-red-300" : "text-zinc-300"
              }`}
            >
              {statusMessage}
            </p>
            {totalPages > 0 ? (
              <p className="text-xs text-zinc-500">
                {totalPages} page{totalPages > 1 ? "s" : ""} detected
              </p>
            ) : null}

            <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
              <canvas
                ref={canvasRef}
                className="aspect-video w-full rounded-lg bg-white"
              />
            </div>

            {videoUrl ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-black/30 p-4">
                <video
                  controls
                  className="w-full rounded-lg border border-white/10"
                  src={videoUrl}
                />
                <a
                  href={videoUrl}
                  download="pdf-to-video.webm"
                  className="inline-flex items-center justify-center rounded-lg border border-white/20 px-4 py-2 text-sm font-medium text-zinc-100 hover:border-white/40"
                >
                  Download video
                </a>
              </div>
            ) : null}
          </div>

          <aside className="flex flex-col gap-4">
            <div className="rounded-3xl border border-white/10 bg-white/5 p-6 backdrop-blur">
              <h2 className="text-lg font-semibold text-white">
                Choose your category
              </h2>
              <p className="mt-1 text-sm text-zinc-400">
                Each category tunes pacing, framing, and polish for a specific
                storytelling moment.
              </p>
            </div>
            <div className="flex flex-col gap-3">
              {categories.map((category) => {
                const selected = category.id === activeCategory.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => pickCategory(category)}
                    className={`rounded-2xl border px-5 py-4 text-left transition ${
                      selected
                        ? "border-white/60 bg-white/10 shadow-[0_0_40px_rgba(255,255,255,0.1)]"
                        : "border-white/5 bg-black/20 hover:border-white/30"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold text-white">
                        {category.title}
                      </h3>
                      {selected ? (
                        <span className="text-xs font-medium uppercase tracking-[0.28em] text-emerald-300">
                          Selected
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-2 text-sm text-zinc-300">
                      {category.summary}
                    </p>
                    <p className="mt-3 text-xs font-medium uppercase tracking-[0.3em] text-zinc-500">
                      Ideal for
                    </p>
                    <ul className="mt-1 flex flex-wrap gap-2 text-xs text-zinc-300">
                      {category.idealFor.map((item) => (
                        <li
                          key={item}
                          className="rounded-full border border-white/10 bg-white/5 px-3 py-1"
                        >
                          {item}
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })}
            </div>
            <div className="rounded-3xl border border-emerald-400/40 bg-emerald-400/10 p-6 text-emerald-50">
              <h2 className="text-lg font-semibold">Why this category?</h2>
              <p className="mt-2 text-sm text-emerald-100/90">
                Document Page Reveal keeps the spotlight on each PDF spread,
                matching the pacing of a live presentation. It&apos;s the
                fastest way to convert static slides into a guided viewing
                experience.
              </p>
              <ul className="mt-4 space-y-2 text-sm text-emerald-100">
                <li>• Crisp frames with automatic letterboxing</li>
                <li>• Custom dwell time per page</li>
                <li>• Ready-to-download WebM output</li>
              </ul>
            </div>
          </aside>
        </section>
      </div>
    </div>
  );
}
