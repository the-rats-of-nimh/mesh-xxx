import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Save } from "lucide-react";
import { cropRect, avatarVersion, clearAvatar, readAvatar, saveAvatar, subscribeAvatars, type AvatarFrame } from "@/lib/pathbook/avatars";
import { Button, lit, litIcon } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function useAvatar(id: string): string | null {
  const version = useSyncExternalStore(subscribeAvatars, avatarVersion, () => 0);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    let objectUrl: string | null = null;
    void readAvatar(id).then((blob) => {
      if (dead) return;
      if (!blob) {
        setUrl(null);
        return;
      }
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      dead = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, version]);
  return url;
}

export function cropDialogEvent(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest("[data-crop-dialog]"));
}

export function AvatarPhoto({ id, className }: { id: string; className?: string }) {
  const url = useAvatar(id);
  if (!url) return null;
  return <img src={url} alt="" className={cn("rounded-full object-cover", className)} />;
}

const VIEW = 240;

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function CropDialog({
  file,
  url,
  onCancel,
  onSave,
}: {
  file: File;
  url: string;
  onCancel: () => void;
  onSave: (frame: AvatarFrame) => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(0.5);
  const [y, setY] = useState(0.5);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const crop = size.width > 0 ? cropRect(size.width, size.height, zoom, x, y) : null;
  const scale = crop ? VIEW / crop.side : 1;

  function move(clientX: number, clientY: number) {
    const start = drag.current;
    if (!start || size.width === 0) return;
    const side = Math.min(size.width, size.height) / zoom;
    const slackX = size.width - side;
    const slackY = size.height - side;
    const shown = VIEW / side;
    setX(slackX <= 0 ? 0.5 : clamp(start.x - (clientX - start.px) / shown / slackX));
    setY(slackY <= 0 ? 0.5 : clamp(start.y - (clientY - start.py) / shown / slackY));
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4"
      role="presentation"
      data-crop-dialog
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="crop-title"
        className="flex w-full max-w-sm flex-col gap-4 rounded-xl border border-border bg-card p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div>
          <h2 id="crop-title" className="text-lg font-medium tracking-tight">
            Crop picture
          </h2>
          <p className="text-sm text-muted-foreground">Drag to move. Zoom to tighten the frame.</p>
        </div>
        <div
          className="mx-auto size-60 cursor-grab touch-none overflow-hidden rounded-full bg-background active:cursor-grabbing"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { px: event.clientX, py: event.clientY, x, y };
          }}
          onPointerMove={(event) => move(event.clientX, event.clientY)}
          onPointerUp={() => {
            drag.current = null;
          }}
        >
          <img
            src={url}
            alt=""
            draggable={false}
            onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            className="max-w-none select-none"
            style={
              crop
                ? { width: size.width * scale, height: size.height * scale, transform: `translate(${-crop.sx * scale}px, ${-crop.sy * scale}px)` }
                : undefined
            }
          />
        </div>
        <label className="flex items-center gap-3 text-xs text-subtle">
          Zoom
          <input
            type="range"
            min={1}
            max={4}
            step={0.05}
            value={zoom}
            aria-valuetext={`${zoom.toFixed(1)} times`}
            onChange={(event) => setZoom(Number(event.target.value))}
            className="min-w-0 flex-1 accent-foreground"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="secondary"
            aria-label="Save"
            disabled={!crop}
            className={cn("size-11 px-0", lit(Boolean(crop)))}
            onClick={() => {
              if (crop) onSave({ zoom, x, y });
            }}
          >
            <Save className={cn("size-5", litIcon(Boolean(crop)))} aria-hidden />
          </Button>
        </div>
        <span className="sr-only">{file.name}</span>
      </div>
    </div>,
    document.body,
  );
}

export function PictureField({ id }: { id: string }) {
  const url = useAvatar(id);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{ file: File; url: string } | null>(null);

  function closeCrop() {
    if (pending) URL.revokeObjectURL(pending.url);
    setPending(null);
  }

  return (
    <div className="flex items-center gap-3">
      {url ? (
        <img src={url} alt="" className="size-12 rounded-full object-cover" />
      ) : (
        <span className="flex size-12 items-center justify-center rounded-full border border-border text-[10px] text-subtle">None</span>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex gap-2">
          <label className="cursor-pointer rounded-md border border-border px-2 py-1 text-xs text-foreground">
            Picture
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setError("");
                if (pending) URL.revokeObjectURL(pending.url);
                setPending({ file, url: URL.createObjectURL(file) });
              }}
            />
          </label>
          {url ? (
            <button type="button" className="text-xs text-subtle" onClick={() => void clearAvatar(id)}>
              Remove
            </button>
          ) : null}
        </div>
        {error ? <p className="text-xs text-bad">{error}</p> : null}
      </div>
      {pending ? (
        <CropDialog
          file={pending.file}
          url={pending.url}
          onCancel={closeCrop}
          onSave={(frame) => {
            const file = pending.file;
            closeCrop();
            void saveAvatar(id, file, frame).catch((reason: unknown) => {
              setError(reason instanceof Error ? reason.message : "That picture could not be saved.");
            });
          }}
        />
      ) : null}
    </div>
  );
}
