import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChangeEvent, ClipboardEvent, DragEvent, FormEvent, ReactNode } from "react";
import { backupFileName } from "./backupFileName";
import type { BackupProgress, BackupResult } from "./exportBackup";
import type { KeepZipResult } from "./keepImport";
import { BackupRestorePanel } from "./BackupRestorePanel";
import { ListFilters } from "./SearchFiltersPanel";
import { EMPTY_DATES, NOTE_SORTS, addDateParams } from "./listFilters";
import type { DateRange, ListCriteria, NoteSort, View } from "./listFilters";
import { PinGate, PinSettings } from "./MobilePinLock";
import { pinSnapshot } from "./pinLock";
import { api } from "./api";
import { listChanged, syncNoteList } from "./listSync";
import type { NoteList, NoteCheck } from "./listSync";
import { UnsavedChangesProvider, useUnsavedChanges } from "./UnsavedChanges";
import { canRetryLinkPreview, displayLinkTitle, getLinkPreview, mergeLinkPreview } from "./linkPreview";
import type { LinkPreview } from "./linkPreview";
import { LANGUAGE_SETTING, LanguageContext, savedLanguage, useI18n, formatMessage } from "./i18n";
import type { Language, MessageKey } from "./i18n";
import { NOTE_COLORS } from "./types";
import { TRASH_RETENTION_MS } from "./trashRetention";
import type { Attachment, ChecklistInput, Note, NoteColor, NoteInput } from "./types";

type NoteDates = Pick<Note, "created_at" | "updated_at">;
type SidebarCounts = { views: Record<View, number>; labels: Record<string, number> };
type ImportCounts = { done: number; total: number; success: number; failed: number; skipped: number };
type ImportProgress = { notes: ImportCounts & { trashed: number }; attachments: ImportCounts };
type NoteDraft = NoteInput & { checklist: ChecklistInput[] };
type PendingImage = { id: string; file: File; previewUrl: string };
type UndoAction = { message: string; undo?: () => Promise<void> };
type BulkOperation = "archive" | "unarchive" | "trash" | "restore" | "permanent" | "addLabels" | "removeLabel";
type BulkResult = { message: string; failed: number };
type CreatedLabel = { label: string; created: boolean };
type LabelGroup = { id: string; name: string };
type LabelDetail = { name: string; group_id: string | null };
type LabelList = { labels: string[]; groups?: LabelGroup[]; labelDetails?: LabelDetail[] };
const GROUP_EXPANSION_SETTING = "mykeep.expandedLabelGroups";

function savedExpandedGroups(): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(GROUP_EXPANSION_SETTING) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
  } catch { return new Set(); }
}

function GroupedLabels({ labels, groups, details, renderLabel, expanded, onToggle }: {
  labels: string[]; groups: LabelGroup[]; details: LabelDetail[]; renderLabel: (name: string) => ReactNode;
  expanded?: Set<string>; onToggle?: (id: string) => void;
}) {
  const { locale } = useI18n();
  const sorted = [...labels].sort((a, b) => a.localeCompare(b, locale));
  const sortedGroups = [...groups].sort((a, b) => a.name.localeCompare(b.name, locale));
  const membership = new Map(details.map((label) => [labelKey(label.name), label.group_id]));
  const groupIds = new Set(groups.map((group) => group.id));
  const flat = sorted.filter((name) => !groupIds.has(membership.get(labelKey(name)) ?? ""));
  return <>
    {sortedGroups.map((group) => <div className="label-group" key={group.id}>
      {onToggle ? <button type="button" className="label-group-toggle" aria-expanded={expanded?.has(group.id) ?? false}
        onClick={() => onToggle(group.id)}><span aria-hidden="true">{expanded?.has(group.id) ? "▾" : "▸"}</span><span className="nav-name">{group.name}</span></button>
        : <div className="label-group-heading">{group.name}</div>}
      {(!onToggle || expanded?.has(group.id)) && <div className="label-group-children">
        {sorted.filter((name) => membership.get(labelKey(name)) === group.id).map(renderLabel)}
      </div>}
    </div>)}
    {groups.length > 0 && flat.length > 0 && <hr className="label-group-divider" />}
    {flat.map(renderLabel)}
  </>;
}
type ScrollAnchor = { id: string | null; top: number; scrollY: number };
type ViewerImage = Pick<Attachment, "id" | "url" | "filename"> & { kind: "attachment" | "preview" };

const emptyNote: NoteDraft = { title: "", body: "", url: "", pinned: false, archived: false, color: "default", card_image: "auto", checklist: [] };
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];
const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
};
const COLOR_LABELS: Record<NoteColor, string> = {
  default: "⚪", red: "🔴", orange: "🟠", yellow: "🟡", green: "🟢", blue: "🔵", purple: "🟣",
};
const PREVIEW_SETTING = "mykeep.richLinkPreview";
const DARK_SETTING = "mykeep.darkMode";
const CARD_TITLE_SETTING = "mykeep.cardShowTitle";
const CARD_BODY_SETTING = "mykeep.cardShowBody";
const REFRESH_SETTING = "mykeep.autoRefreshSeconds";
const REFRESH_SECONDS = [10, 30, 60] as const;
type RefreshSeconds = typeof REFRESH_SECONDS[number];
const SORT_SETTING = "mykeep.sortOrder";
const LAST_BACKUP_SETTING = "mykeep.lastBackup";
type LastBackup = { at: string; notes: number; attachmentsFailed: number; method: "file" | "download" };
function savedLastBackup(): LastBackup | null {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_BACKUP_SETTING) ?? "null");
    return value && typeof value.at === "string" && Number.isFinite(Date.parse(value.at))
      && Number.isSafeInteger(value.notes) && value.notes >= 0
      && Number.isSafeInteger(value.attachmentsFailed) && value.attachmentsFailed >= 0
      && ["file", "download"].includes(value.method) ? value : null;
  } catch { return null; }
}

function layoutNoteGrids(root: HTMLElement) {
  for (const grid of root.querySelectorAll<HTMLElement>(".grid")) {
    const style = getComputedStyle(grid);
    const columns = Number.parseInt(style.getPropertyValue("--card-columns"), 10);
    const gap = Number.parseFloat(style.getPropertyValue("--card-gap"));
    const cards = [...grid.querySelectorAll<HTMLElement>(":scope > .card")];
    cards.forEach((card, index) => {
      const column = String(index % columns + 1);
      if (card.style.gridColumn !== column) card.style.gridColumn = column;
    });
    const heights = cards.map((card) => Math.ceil(card.getBoundingClientRect().height));
    const bottoms = Array<number>(columns).fill(1);
    let previousStart = 1;
    const rows = heights.map((height, index) => {
      const column = index % columns;
      // Keep column order and never place a later card above an earlier card.
      const start = Math.max(bottoms[column], previousStart + (index > 0 && column === 0 ? 1 : 0));
      bottoms[column] = start + height + gap;
      previousStart = start;
      return `${start} / span ${height}`;
    });
    cards.forEach((card, index) => {
      if (card.style.gridRow !== rows[index]) card.style.gridRow = rows[index];
    });
  }
}

function restoreListAnchor(anchor: ScrollAnchor) {
  const card = [...document.querySelectorAll<HTMLElement>(".card[data-note-id]")]
    .find((element) => element.dataset.noteId === anchor.id);
  window.scrollTo({ top: card ? window.scrollY + card.getBoundingClientRect().top - anchor.top : anchor.scrollY, behavior: "instant" });
}

function SettingsIcon() {
  return <span className="settings-icon" aria-hidden="true" />;
}

function ImageViewer({ images, initialIndex, onClose }: { images: ViewerImage[]; initialIndex: number; onClose: () => void }) {
  const { t, locale } = useI18n();
  const countFormat = new Intl.NumberFormat(locale);
  const [index, setIndex] = useState(initialIndex);
  const closeRef = useRef<HTMLButtonElement>(null);
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const image = images[index];
  function move(direction: number) {
    setIndex((current) => (current + direction + images.length) % images.length);
  }
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      previousFocus?.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        setIndex((current) => (current + (event.key === "ArrowLeft" ? -1 : 1) + images.length) % images.length);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [images.length, onClose]);
  return <div className="image-viewer" role="dialog" aria-modal="true" aria-label={t("画像ビューア")}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="image-viewer-toolbar">
      <span aria-live="polite">{countFormat.format(index + 1)} / {countFormat.format(images.length)}</span>
      {image.kind === "preview" && <a href={image.url} target="_blank" rel="noopener noreferrer">{t("元画像を開く")}</a>}
      <button type="button" ref={closeRef} aria-label={t("画像ビューアを閉じる")} title={t("閉じる")} onClick={onClose}>×</button>
    </div>
    <div className="image-viewer-stage"
      onTouchStart={(event) => { touchRef.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }}
      onTouchEnd={(event) => {
        const start = touchRef.current;
        touchRef.current = null;
        const end = event.changedTouches[0];
        if (!start || !end || event.touches.length) return;
        const dx = end.clientX - start.x;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(end.clientY - start.y)) move(dx < 0 ? 1 : -1);
      }} onTouchCancel={() => { touchRef.current = null; }}>
      <img src={image.url} alt={image.filename} draggable={false} referrerPolicy={image.kind === "preview" ? "no-referrer" : undefined} />
    </div>
    <div className="image-viewer-navigation">
      <button type="button" disabled={images.length < 2} onClick={() => move(-1)} aria-label={t("前の画像")}>{t("← 前")}</button>
      <button type="button" disabled={images.length < 2} onClick={() => move(1)} aria-label={t("次の画像")}>{t("次 →")}</button>
    </div>
  </div>;
}

function NoteReader({ note, onClose, onEdit }: { note: Note; onClose: () => void; onEdit: () => void }) {
  const { t, locale } = useI18n();
  const [imageIndex, setImageIndex] = useState<number | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const images: ViewerImage[] = note.attachments.filter((a) => IMAGE_TYPES.includes(a.mime_type))
    .map(({ id, url, filename }) => ({ id, url, filename, kind: "attachment" }));
  if (note.preview_image) images.push({ id: "link-preview", url: note.preview_image, filename: t("サムネイル"), kind: "preview" });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });
    return () => { document.body.style.overflow = overflow; previous?.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    if (imageIndex !== null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key !== "Tab") return;
      const elements = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]');
      if (!elements?.length) return;
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, imageIndex]);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return <>
    <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="note-reader" data-color={note.color} role="dialog" aria-modal="true" aria-label={t("メモを読む")} ref={dialogRef}>
        <div className="editor-heading"><strong>{t("メモを読む")}</strong><div>
          {!note.deleted_at && <button type="button" className="primary" onClick={onEdit}>{t("編集する")}</button>}
          <button type="button" className="close" ref={closeRef} aria-label={t("閉じる")} onClick={onClose}>×</button>
        </div></div>
        <h2>{note.title || t("無題のメモ")}</h2>
        <div className="reader-body" tabIndex={0}>{note.body}</div>
        {note.url && <a href={note.url} target="_blank" rel="noopener noreferrer">{note.url}</a>}
        {note.checklist.length > 0 && <ul className="reader-checklist" aria-label={t("チェックリスト")}>{note.checklist.map((item) =>
          <li key={item.id}><span role="img" aria-label={item.checked ? t("完了") : t("未完了")}>{item.checked ? "☑" : "☐"}</span> {item.text}</li>)}</ul>}
        {note.labels.length > 0 && <div className="selected-labels">{note.labels.map((label) => <span className="selected-label" key={label}>{label}</span>)}</div>}
        {images.length > 0 && <div className="reader-images">{images.map((image, index) => <button key={image.id} type="button" className="image-thumbnail"
          aria-label={t("{0}を拡大表示", { 0: image.filename })} onClick={() => setImageIndex(index)}>
          <img src={image.url} alt={image.filename} loading="lazy" referrerPolicy="no-referrer" /></button>)}</div>}
        {note.attachments.filter((a) => !IMAGE_TYPES.includes(a.mime_type)).map((a) => <a key={a.id} href={a.url} download={a.filename}>{a.filename}</a>)}
        <div className="editor-dates"><div>{t("作成日時")} <time dateTime={note.created_at}>{formatTimestamp(note.created_at, dateFormat)}</time></div>
          <div>{t("更新日時")} <time dateTime={note.updated_at}>{formatTimestamp(note.updated_at, dateFormat)}</time></div></div>
      </section>
    </div>
    {imageIndex !== null && <ImageViewer images={images} initialIndex={imageIndex} onClose={() => setImageIndex(null)} />}
  </>;
}

function labelKey(name: string): string {
  return name.trim().normalize("NFC").toLowerCase();
}

function normalizedLabelName(value: string): string | null {
  const name = value.trim().normalize("NFC");
  return name && name.length <= 100 ? name : null;
}

function trashRemainingDays(deletedAt: string | null): number | null {
  const deleted = deletedAt ? Date.parse(deletedAt) : NaN;
  if (!Number.isFinite(deleted)) return null;
  const day = 24 * 60 * 60 * 1000;
  return Math.max(0, Math.ceil((deleted + TRASH_RETENTION_MS - Date.now()) / day));
}

function savedSetting(key: string, fallback: boolean): boolean {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value === "true";
  } catch {
    return fallback;
  }
}

function savedRefreshSeconds(): RefreshSeconds {
  try {
    const value = window.localStorage.getItem(REFRESH_SETTING);
    return REFRESH_SECONDS.find((seconds) => String(seconds) === value) ?? 30;
  } catch {
    return 30;
  }
}

function savedSortOrder(): NoteSort {
  try {
    const value = window.localStorage.getItem(SORT_SETTING);
    return NOTE_SORTS.find((sort) => sort === value) ?? "updated_desc";
  } catch {
    return "updated_desc";
  }
}

function formatTimestamp(value: string, formatter: Intl.DateTimeFormat): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : formatter.format(date);
}

function listParams(view: View, search: string, label: string, sort: NoteSort, dates: DateRange): URLSearchParams {
  const params = new URLSearchParams({ view, sort });
  if (search.trim()) params.set("q", search.trim());
  if (label) params.set("label", label);
  addDateParams(params, dates);
  return params;
}

function listPath(view: View, search: string, label: string, offset: number, sort: NoteSort, dates: DateRange): string {
  const params = listParams(view, search, label, sort, dates);
  params.set("offset", String(offset));
  return `/api/notes?${params}`;
}

type CardImage = { url: string; kind: "attachment" | "preview"; extra: number };

function resolveCardImage(note: Note, preview: LinkPreview | null): CardImage | null {
  const images = note.attachments.filter((item) => IMAGE_TYPES.includes(item.mime_type));
  const extra = Math.max(0, images.length + (note.preview_image ? 1 : 0) - 1);
  if (note.card_image === "preview" && note.preview_image) return { url: note.preview_image, kind: "preview", extra };
  if (note.card_image?.startsWith("attachment:")) {
    const selected = images.find((item) => item.id === note.card_image.slice(11));
    if (selected) return { url: selected.url, kind: "attachment", extra };
  }
  // 未指定・参照先消失は従来の自動表示へ戻す。
  if (images.length) return { url: images[0].url, kind: "attachment", extra: images.length - 1 };
  return preview?.image ? { url: preview.image, kind: "preview", extra: 0 } : null;
}

function notePreview(note: Note, showTitle: boolean, showBody: boolean, showArchive: boolean, cardImage: CardImage | null, t: (key: MessageKey, values?: Record<string, string | number>) => string) {
  const imageAttachments = note.attachments.filter((item) => IMAGE_TYPES.includes(item.mime_type));
  return <>
    {note.pinned && <span className="pin-label">{t("📌 ピン留め")}</span>}
    {showArchive && note.archived && <span className="pin-label">{t("📦 アーカイブ")}</span>}
    {showTitle && note.title && <strong>{note.title}</strong>}
    {showBody && note.body && <span className="body-preview">{note.body}</span>}
    {note.checklist.length > 0 && <span className="checklist-preview">
      {note.checklist.map((item) => <span className={item.checked ? "checked" : ""} key={item.id}>
        {item.checked ? "☑" : "☐"} {item.text}
      </span>)}
    </span>}
    {note.labels.length > 0 && <span className="label-list">
      {note.labels.map((label) => <span className="label-chip" key={label}>{label}</span>)}
    </span>}
    {cardImage && (
      <span className="card-photo">
        <img src={cardImage.url} alt="" loading="lazy" referrerPolicy={cardImage.kind === "preview" ? "no-referrer" : undefined} />
        {cardImage.extra > 0 && <span className="photo-count">+{cardImage.extra}</span>}
      </span>
    )}
    {note.attachments.length > imageAttachments.length && <span className="pin-label">{t("📎 添付ファイル {0}件", { 0: note.attachments.length - imageAttachments.length })}</span>}
  </>;
}

function LabelCreator({ disabled, onCreate }: { disabled: boolean; onCreate: (name: string) => Promise<CreatedLabel> }) {
  const { t, uiMessage } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pendingRef = useRef(false);
  async function add() {
    if (disabled || pendingRef.current) return;
    setMessage("");
    setError("");
    const normalized = normalizedLabelName(name);
    if (!normalized) { setError("ラベル名は1〜100文字で入力してください。"); return; }
    pendingRef.current = true;
    try {
      const result = await onCreate(normalized);
      setMessage(result.created ? `「${result.label}」を作成しました。` : `「${result.label}」は既に存在します。`);
      setName("");
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ラベルを作成できませんでした。");
    } finally { pendingRef.current = false; }
  }
  return <div className="standalone-label-creator">
    <button type="button" className="create-label-button" disabled={disabled} aria-expanded={open}
      onClick={() => { setOpen((current) => !current); setMessage(""); setError(""); }}>{t("＋ 新規ラベルを作成")}</button>
    {open && <div className="new-label-row">
      <input aria-label={t("新しいラベル名")} placeholder={t("新しいラベル名")} maxLength={100} value={name} disabled={disabled}
        onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void add(); } }} />
      <button type="button" disabled={disabled || !name.trim()} onClick={() => void add()}>{t("追加")}</button>
    </div>}
    {message && <p role="status">{uiMessage(message)}</p>}
    {error && <p className="error" role="alert">{uiMessage(error)}</p>}
  </div>;
}

export default function App() {
  const [language, setLanguage] = useState<Language>(savedLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    try { localStorage.setItem(LANGUAGE_SETTING, language); } catch { /* In-memory settings still work. */ }
  }, [language]);
  return <LanguageContext.Provider value={{ language, setLanguage }}><UnsavedChangesProvider><PinGate><MyKeep /></PinGate></UnsavedChangesProvider></LanguageContext.Provider>;
}

function MyKeep() {
  const { language, setLanguage, locale, t, uiMessage } = useI18n();
  const countFormat = new Intl.NumberFormat(locale);
  const cardDateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "short" });
  const editorDateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const [view, setView] = useState<View>("active");
  const [sortOrder, setSortOrder] = useState<NoteSort>(savedSortOrder);
  const [dateRange, setDateRange] = useState<DateRange>(EMPTY_DATES);
  const [readingNote, setReadingNote] = useState<Note | null>(null);
  const [lastBackup, setLastBackup] = useState<LastBackup | null>(savedLastBackup);
  const [backupRecordError, setBackupRecordError] = useState(false);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [searchComposing, setSearchComposing] = useState(false);
  useEffect(() => {
    if (searchComposing) return;
    const timer = window.setTimeout(() => setSearch(searchInput), 350);
    return () => window.clearTimeout(timer);
  }, [searchInput, searchComposing]);
  const [labelFilter, setLabelFilter] = useState("");
  const [availableLabels, setAvailableLabels] = useState<string[]>([]);
  const [labelGroups, setLabelGroups] = useState<LabelGroup[]>([]);
  const [labelDetails, setLabelDetails] = useState<LabelDetail[]>([]);
  const [expandedGroups, setExpandedGroups] = useState(savedExpandedGroups);
  useEffect(() => {
    try { localStorage.setItem(GROUP_EXPANSION_SETTING, JSON.stringify([...expandedGroups])); } catch { /* In-memory expansion still works. */ }
  }, [expandedGroups]);
  const [counts, setCounts] = useState<SidebarCounts | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [pullDistance, setPullDistance] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [working, setWorking] = useState(false);
  const [undoAction, setUndoAction] = useState<UndoAction | null>(null);
  const [undoing, setUndoing] = useState(false);
  const undoingRef = useRef(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(() => new Set());
  const [bulkLabelsOpen, setBulkLabelsOpen] = useState(false);
  const [bulkLabels, setBulkLabels] = useState<string[]>([]);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const labelRenameAliasesRef = useRef(new Map<string, string>());
  const bulkWorkingRef = useRef(false);
  const preservedLabelFilterRef = useRef("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorDates, setEditorDates] = useState<NoteDates | null>(null);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const editorBaselineRef = useRef("");
  const editorVersionRef = useRef<string | null>(null);
  const createAttemptRef = useRef<{ body: string; key: string } | null>(null);
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [labelMenuOpen, setLabelMenuOpen] = useState(false);
  const [creatingLabel, setCreatingLabel] = useState(false);
  const [newLabelName, setNewLabelName] = useState("");
  const [editorAttachments, setEditorAttachments] = useState<Attachment[]>([]);
  const [editorPreviewImage, setEditorPreviewImage] = useState("");
  const [viewerImageId, setViewerImageId] = useState<string | null>(null);
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [draggingImage, setDraggingImage] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<BackupProgress | null>(null);
  const [exportResult, setExportResult] = useState<BackupResult | null>(null);
  const [exportMessage, setExportMessage] = useState("");
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [labelManagerOpen, setLabelManagerOpen] = useState(false);
  const [labelsToDelete, setLabelsToDelete] = useState<string[]>([]);
  const [labelDeleteConfirm, setLabelDeleteConfirm] = useState(false);
  const [deletingLabels, setDeletingLabels] = useState(false);
  const [creatingStandaloneLabel, setCreatingStandaloneLabel] = useState(false);
  const [labelDeleteError, setLabelDeleteError] = useState("");
  const [editingLabel, setEditingLabel] = useState<string | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renamingLabel, setRenamingLabel] = useState(false);
  const [renameError, setRenameError] = useState("");
  const renamingLabelRef = useRef(false);
  const labelRenameInputRef = useRef<HTMLInputElement>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const [groupRenameName, setGroupRenameName] = useState("");
  const [groupDeleteId, setGroupDeleteId] = useState<string | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);
  const groupBusyRef = useRef(false);
  const [groupError, setGroupError] = useState("");
  const groupRenameInputRef = useRef<HTMLInputElement>(null);
  const [destinationGroup, setDestinationGroup] = useState("");
  const [movedLabelCount, setMovedLabelCount] = useState<number | null>(null);
  useEffect(() => {
    const input = editingLabel ? labelRenameInputRef.current : editingGroup ? groupRenameInputRef.current : null;
    if (input) {
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: "nearest" });
    }
  }, [editingLabel, editingGroup]);
  const [importOpen, setImportOpen] = useState(false);
  const [importKind, setImportKind] = useState<"keep" | "backup" | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [richLinkPreview, setRichLinkPreview] = useState(() => savedSetting(PREVIEW_SETTING, true));
  const [cardShowTitle, setCardShowTitle] = useState(() => savedSetting(CARD_TITLE_SETTING, true));
  const [cardShowBody, setCardShowBody] = useState(() => savedSetting(CARD_BODY_SETTING, true));
  const [darkMode, setDarkMode] = useState(() => savedSetting(DARK_SETTING, false));
  const [autoRefreshSeconds, setAutoRefreshSeconds] = useState(savedRefreshSeconds);
  const [previews, setPreviews] = useState<Record<string, LinkPreview | null>>({});
  const settingsMenuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const labelMenuRef = useRef<HTMLDivElement>(null);
  const pendingImagesRef = useRef<PendingImage[]>([]);
  const notesRef = useRef(notes);
  const revisionRef = useRef<number | null>(null);
  const lastListPathRef = useRef("");
  const selectionListPathRef = useRef("");
  const refreshingRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const moreControllerRef = useRef<AbortController | null>(null);
  const checkControllerRef = useRef<AbortController | null>(null);
  const listGenerationRef = useRef(0);
  const pagesLoadedRef = useRef(1);
  const pageLoadFailedRef = useRef(false);
  const hasMoreRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const mainContentRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const swipeClickUntilRef = useRef(0);
  const scrollAnchorRef = useRef<ScrollAnchor | null>(null);
  const deepLinkNoteRef = useRef(new URL(window.location.href).searchParams.get("note"));

  useUnsavedChanges(Boolean(draft && (JSON.stringify({ draft, labels: selectedLabels }) !== editorBaselineRef.current
    || pendingImages.length > 0)));

  useEffect(() => {
    if (!undoAction || undoing) return;
    const timer = window.setTimeout(() => setUndoAction(null), 5000);
    return () => window.clearTimeout(timer);
  }, [undoAction, undoing]);

  useEffect(() => {
    if (!bulkResult) return;
    const timer = window.setTimeout(() => setBulkResult(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [bulkResult]);

  useEffect(() => {
    const id = deepLinkNoteRef.current;
    if (!id) return;
    const controller = new AbortController();
    const clearLink = () => {
      deepLinkNoteRef.current = null;
      const url = new URL(window.location.href);
      url.searchParams.delete("note");
      window.history.replaceState(window.history.state, "", url);
    };
    api<{ note: Note }>(`/api/notes/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(({ note }) => {
        if (controller.signal.aborted) return;
        if (note.deleted_at) {
          setView("trash");
        } else {
          openEditor(note);
        }
        clearLink();
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "メモが見つかりません。");
        clearLink();
      });
    return () => controller.abort();
  }, []);

  useEffect(() => { notesRef.current = notes; }, [notes]);
  useLayoutEffect(() => {
    const root = mainContentRef.current;
    if (!root) return;
    let frame = 0;
    let width = root.getBoundingClientRect().width;
    const scheduleLayout = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => layoutNoteGrids(root));
    };
    const anchor = scrollAnchorRef.current;
    scrollAnchorRef.current = null;
    if (anchor) {
      layoutNoteGrids(root);
      restoreListAnchor(anchor);
    } else {
      scheduleLayout();
    }
    const observer = new ResizeObserver((entries) => {
      const nextWidth = entries.find((entry) => entry.target === root)?.contentRect.width ?? width;
      // Grid height changes after layout; only root width or card sizes need another pass.
      if (nextWidth !== width || entries.some((entry) => entry.target !== root)) scheduleLayout();
      width = nextWidth;
    });
    observer.observe(root);
    root.querySelectorAll<HTMLElement>(".card").forEach((card) => observer.observe(card));
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [notes, view, selecting, cardShowTitle, cardShowBody]);
  useEffect(() => {
    const path = listPath(view, search, labelFilter, 0, sortOrder, dateRange);
    if (path === selectionListPathRef.current) return;
    selectionListPathRef.current = path;
    setSelectedNoteIds(new Set());
    setSelecting(false);
    setBulkLabelsOpen(false);
    preservedLabelFilterRef.current = "";
  }, [view, search, labelFilter, sortOrder, dateRange]);
  useEffect(() => {
    const loaded = new Set(notes.map((note) => note.id));
    setSelectedNoteIds((current) => {
      const remaining = new Set([...current].filter((id) => loaded.has(id)));
      return remaining.size === current.size ? current : remaining;
    });
  }, [notes]);
  useEffect(() => { pendingImagesRef.current = pendingImages; }, [pendingImages]);
  useEffect(() => () => {
    // Activity suspends effects when locked; the draft and its image URLs live
    // until the editor is closed (clearPendingImages) or this page is discarded.
    if (pinSnapshot().phase === "unlocked") pendingImagesRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";
    try {
      window.localStorage.setItem(DARK_SETTING, String(darkMode));
      window.localStorage.setItem(PREVIEW_SETTING, String(richLinkPreview));
      window.localStorage.setItem(CARD_TITLE_SETTING, String(cardShowTitle));
      window.localStorage.setItem(CARD_BODY_SETTING, String(cardShowBody));
      window.localStorage.setItem(REFRESH_SETTING, String(autoRefreshSeconds));
      window.localStorage.setItem(SORT_SETTING, sortOrder);
    } catch { /* 保存できない環境でも画面内の設定は使える。 */ }
  }, [darkMode, richLinkPreview, cardShowTitle, cardShowBody, autoRefreshSeconds, sortOrder]);

  useEffect(() => {
    const controller = new AbortController();
    const path = listPath(view, search, labelFilter, 0, sortOrder, dateRange);
    const changedFilter = path !== lastListPathRef.current;
    lastListPathRef.current = path;
    const generation = ++listGenerationRef.current;
    checkControllerRef.current?.abort();
    moreControllerRef.current?.abort();
    moreControllerRef.current = null;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    pageLoadFailedRef.current = false;
    setMoreError("");
    const pages = changedFilter ? 1 : pagesLoadedRef.current;
    refreshingRef.current = true;
    if (changedFilter) {
      window.scrollTo({ top: 0, behavior: "instant" });
      scrollAnchorRef.current = null;
      revisionRef.current = null;
      pagesLoadedRef.current = 1;
      notesRef.current = [];
      hasMoreRef.current = false;
      setLoading(true);
      setNotes([]);
      setHasMore(false);
    }
    // A background list refresh must not erase the editor's upload/retry error.
    if (!draft) setError("");
    async function refresh() {
      try {
        const data = await syncNoteList(listParams(view, search, labelFilter, sortOrder, dateRange),
          changedFilter ? [] : notesRef.current, pages * 50, controller.signal);
        const collected = data.notes;
        const more = data.hasMore;
        const revision = data.revision;
        const fetchedPages = Math.max(1, Math.ceil(collected.length / 50));
        if (!controller.signal.aborted) {
          const orderChanged = notesRef.current.some((note, index) =>
            note.id !== collected[index]?.id || note.pinned !== collected[index]?.pinned);
          if (!changedFilter && orderChanged) {
            if (!scrollAnchorRef.current) scrollAnchorRef.current = captureListAnchor();
          } else {
            scrollAnchorRef.current = null;
          }
          notesRef.current = collected;
          if (revision !== null) revisionRef.current = revision;
          pagesLoadedRef.current = fetchedPages;
          hasMoreRef.current = more;
          setNotes(collected);
          setHasMore(more);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          scrollAnchorRef.current = null;
          setError(cause instanceof Error ? cause.message : "読み込みに失敗しました。");
        }
      } finally {
        if (!controller.signal.aborted && generation === listGenerationRef.current) {
          refreshingRef.current = false;
          setLoading(false);
          setPullRefreshing(false);
        }
      }
    }
    void refresh();
    return () => controller.abort();
  }, [view, search, labelFilter, sortOrder, dateRange, reload]);

  useEffect(() => {
    const controller = new AbortController();
    api<LabelList>("/api/labels", { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setAvailableLabels(data.labels);
        setLabelGroups(data.groups ?? []);
        setLabelDetails(data.labelDetails ?? []);
        setLabelFilter((current) => current && !data.labels.includes(current)
          && current !== preservedLabelFilterRef.current ? "" : current);
      })
      .catch(() => { /* Keep the last known labels when a refresh fails. */ });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    api<SidebarCounts>("/api/counts", { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setCounts(data); })
      .catch(() => { /* 件数取得の失敗では表示中の一覧を変えない。 */ });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    let active = true;
    let checking = false;
    async function checkForNewNotes() {
      if (pinSnapshot().phase !== "unlocked" || document.visibilityState !== "visible" || refreshingRef.current || loadingMoreRef.current || bulkWorkingRef.current || checking) return;
      checking = true;
      const controller = new AbortController();
      checkControllerRef.current = controller;
      try {
        const query = listParams(view, search, labelFilter, sortOrder, dateRange);
        if (revisionRef.current !== null) query.set("since", String(revisionRef.current));
        const data = await api<NoteCheck>(`/api/notes/check?${query}`, { signal: controller.signal });
        const revisionChanged = revisionRef.current !== null && data.revision !== revisionRef.current;
        if (active && !controller.signal.aborted && !refreshingRef.current && !loadingMoreRef.current
          && !bulkWorkingRef.current && !data.unchanged && revisionChanged) reloadList();
      } catch { /* 自動確認の失敗は表示中の一覧に影響させない。 */ }
      finally {
        checking = false;
        if (checkControllerRef.current === controller) checkControllerRef.current = null;
      }
    }
    const interval = window.setInterval(() => { void checkForNewNotes(); }, autoRefreshSeconds * 1000);
    const onFocus = () => { void checkForNewNotes(); };
    const onVisibility = () => { if (document.visibilityState === "visible") void checkForNewNotes(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      checkControllerRef.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [view, search, labelFilter, sortOrder, dateRange, autoRefreshSeconds]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore || loading || loadingMore) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    }, { rootMargin: "0px 0px 240px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [notes, hasMore, loading, loadingMore, reload, view, search, labelFilter, sortOrder, dateRange]);

  useEffect(() => () => { moreControllerRef.current?.abort(); }, []);

  useEffect(() => {
    const clearSwipeClick = () => { swipeClickUntilRef.current = 0; };
    const onClick = (event: MouseEvent) => {
      if (Date.now() >= swipeClickUntilRef.current) return;
      clearSwipeClick();
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // A new touch is a separate tap; suppress only the click following a completed swipe.
    document.addEventListener("touchstart", clearSwipeClick, { capture: true, passive: true });
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("touchstart", clearSwipeClick, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  useEffect(() => {
    const content = menuOpen ? sidebarRef.current : mainContentRef.current;
    if (!content || draft || readingNote || viewerImageId || settingsOpen || labelManagerOpen || importOpen || exportOpen
      || importing || exporting || bulkLabelsOpen || settingsMenuOpen || selecting || working || undoing) return;
    let start: { x: number; y: number } | null = null;
    let direction: "horizontal" | "vertical" | null = null;
    let canPull = false;
    let distance = 0;
    const reset = () => { start = null; direction = null; distance = 0; setPullDistance(0); };
    const chooseDirection = (dx: number, dy: number) => {
      if (direction || Math.max(Math.abs(dx), Math.abs(dy)) < 12) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.3) direction = "horizontal";
      else if (Math.abs(dy) >= Math.abs(dx)) direction = "vertical";
    };
    const onStart = (event: TouchEvent) => {
      reset();
      if (event.touches.length !== 1 || refreshingRef.current
        || !window.matchMedia("(pointer: coarse), (max-width: 760px)").matches) return;
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      canPull = !menuOpen && window.scrollY <= 3;
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      if (event.touches.length !== 1 || refreshingRef.current) { reset(); return; }
      const dy = event.touches[0].clientY - start.y;
      const dx = event.touches[0].clientX - start.x;
      chooseDirection(dx, dy);
      if (direction === "horizontal") {
        if (window.matchMedia("(max-width: 760px)").matches && (menuOpen ? dx < 0 : dx > 0)
          && event.cancelable) event.preventDefault();
        return;
      }
      if (direction !== "vertical" || !canPull) return;
      if (window.scrollY > 3 || dy <= 0) { reset(); return; }
      if (event.cancelable) event.preventDefault();
      distance = Math.min(100, dy * .6);
      setPullDistance(distance);
    };
    const onEnd = (event: TouchEvent) => {
      const end = event.changedTouches[0];
      if (start && end && !event.touches.length) {
        const dx = end.clientX - start.x;
        const dy = end.clientY - start.y;
        chooseDirection(dx, dy);
        if (window.matchMedia("(max-width: 760px)").matches && direction === "horizontal"
          && (menuOpen ? dx < -60 : dx > 60) && Math.abs(dx) > Math.abs(dy) * 1.3) {
          if (event.cancelable) event.preventDefault();
          swipeClickUntilRef.current = Date.now() + 700;
          reset();
          setMenuOpen(!menuOpen);
          return;
        }
      }
      const shouldRefresh = start && !event.touches.length && direction === "vertical" && canPull
        && distance >= 70 && window.scrollY <= 3 && !refreshingRef.current;
      reset();
      if (shouldRefresh) { setPullRefreshing(true); refreshCurrent(); }
    };
    content.addEventListener("touchstart", onStart, { passive: true });
    content.addEventListener("touchmove", onMove, { passive: false });
    content.addEventListener("touchend", onEnd, { passive: false });
    content.addEventListener("touchcancel", reset);
    return () => {
      content.removeEventListener("touchstart", onStart);
      content.removeEventListener("touchmove", onMove);
      content.removeEventListener("touchend", onEnd);
      content.removeEventListener("touchcancel", reset);
      reset();
    };
  }, [draft, readingNote, viewerImageId, settingsOpen, labelManagerOpen, importOpen, exportOpen, importing, exporting, bulkLabelsOpen, menuOpen, settingsMenuOpen, selecting, working, undoing]);

  useEffect(() => {
    if (!richLinkPreview) return;
    let active = true;
    const urls = new Set(notes.map((note) => note.url).filter(Boolean));
    const fetchPreview = (url: string) => {
      if (document.visibilityState !== "visible" || !navigator.onLine || pinSnapshot().phase !== "unlocked") return;
      void getLinkPreview(url).then((preview) => {
        if (active) setPreviews((current) => current[url] === preview ? current : { ...current, [url]: preview });
      });
    };
    for (const url of urls) fetchPreview(url);
    const retryFailed = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine || pinSnapshot().phase !== "unlocked") return;
      for (const url of urls) if (canRetryLinkPreview(url)) fetchPreview(url);
    };
    const timer = window.setInterval(retryFailed, 30_000);
    const resumePreviews = () => { for (const url of urls) fetchPreview(url); };
    window.addEventListener("online", resumePreviews);
    document.addEventListener("visibilitychange", resumePreviews);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("online", resumePreviews);
      document.removeEventListener("visibilitychange", resumePreviews);
    };
  }, [notes, richLinkPreview]);

  useEffect(() => {
    if (!settingsMenuOpen) return;
    const closeOutside = (event: MouseEvent) => {
      if (!settingsMenuRef.current?.contains(event.target as Node)) setSettingsMenuOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSettingsMenuOpen(false);
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [settingsMenuOpen]);

  useEffect(() => {
    if (!labelMenuOpen) return;
    const closeOutside = (event: MouseEvent) => {
      if (!labelMenuRef.current?.contains(event.target as Node)) setLabelMenuOpen(false);
    };
    document.addEventListener("mousedown", closeOutside);
    return () => document.removeEventListener("mousedown", closeOutside);
  }, [labelMenuOpen]);

  function clearPendingImages() {
    pendingImagesRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    pendingImagesRef.current = [];
    setPendingImages([]);
  }

  function closeEditor() {
    createAttemptRef.current = null;
    setViewerImageId(null);
    setEditorPreviewImage("");
    setEditorDates(null);
    clearPendingImages();
    setDraft(null);
    setLabelMenuOpen(false);
    setCreatingLabel(false);
    setDraggingImage(false);
  }

  function requestCloseEditor() {
    const changed = draft && (JSON.stringify({ draft, labels: selectedLabels }) !== editorBaselineRef.current
      || pendingImagesRef.current.length > 0);
    if (changed && !window.confirm(t("保存していない変更があります。保存せずに閉じますか？"))) return;
    closeEditor();
  }

  function openEditor(note?: Note) {
    createAttemptRef.current = null;
    setReadingNote(null);
    setViewerImageId(null);
    setError("");
    clearPendingImages();
    setEditingId(note?.id ?? null);
    setEditorDates(note ? { created_at: note.created_at, updated_at: note.updated_at } : null);
    setEditorAttachments(note?.attachments ?? []);
    setEditorPreviewImage(note?.preview_image ?? "");
    setSelectedLabels(note?.labels ?? []);
    setLabelMenuOpen(false);
    setCreatingLabel(false);
    setNewLabelName("");
    const nextDraft: NoteDraft = note
      ? { title: note.title, body: note.body, url: note.url, pinned: note.pinned, archived: note.archived, color: note.color,
        card_image: note.card_image ?? "auto",
        checklist: note.checklist.map(({ text, checked }) => ({ text, checked })) }
      : { ...emptyNote, archived: view === "archived" };
    setDraft(nextDraft);
    editorBaselineRef.current = JSON.stringify({ draft: nextDraft, labels: note?.labels ?? [] });
    editorVersionRef.current = note?.updated_at ?? null;
  }

  function toggleLabel(name: string) {
    setSelectedLabels((current) => current.some((label) => labelKey(label) === labelKey(name))
      ? current.filter((label) => labelKey(label) !== labelKey(name))
      : current.length < 50 ? [...current, name] : current);
  }

  function addNewLabel() {
    const name = normalizedLabelName(newLabelName);
    if (!name) {
      setError("ラベル名は1〜100文字で入力してください。");
      return;
    }
    const existing = [...availableLabels, ...selectedLabels].find((label) => labelKey(label) === labelKey(name));
    const selected = existing ?? name;
    if (!selectedLabels.some((label) => labelKey(label) === labelKey(selected))) {
      if (selectedLabels.length >= 50) {
        setError("ラベルは50件まで選択できます。");
        return;
      }
      setSelectedLabels((current) => [...current, selected]);
    }
    setNewLabelName("");
    setCreatingLabel(false);
    setError("");
  }

  async function createStandaloneLabel(name: string, selectForBulk = false): Promise<CreatedLabel> {
    setCreatingStandaloneLabel(true);
    try {
      const result = await api<CreatedLabel>("/api/labels", { method: "POST", body: JSON.stringify({ name }) });
      setAvailableLabels((current) => [...current.filter((label) => labelKey(label) !== labelKey(result.label)), result.label].sort());
      if (selectForBulk) setBulkLabels((current) => current.some((label) => labelKey(label) === labelKey(result.label)) ? current : [...current, result.label]);
      reloadList();
      return result;
    } finally { setCreatingStandaloneLabel(false); }
  }

  function selectView(nextView: View) {
    setView(nextView);
    setLabelFilter("");
    setMenuOpen(false);
  }

  function selectLabel(name: string) {
    setView("active");
    setLabelFilter(name);
    setMenuOpen(false);
  }

  function closeLabelManager() {
    setLabelManagerOpen(false);
    setLabelsToDelete([]);
    setLabelDeleteConfirm(false);
    setLabelDeleteError("");
    cancelLabelRename();
    setEditingGroup(null);
    setGroupDeleteId(null);
    setNewGroupName("");
    setGroupError("");
    setDestinationGroup("");
    setMovedLabelCount(null);
  }

  function openLabelManager() {
    setLabelsToDelete([]);
    setLabelDeleteConfirm(false);
    setLabelDeleteError("");
    cancelLabelRename();
    setEditingGroup(null);
    setGroupDeleteId(null);
    setGroupError("");
    setDestinationGroup("");
    setMovedLabelCount(null);
    setLabelManagerOpen(true);
    setMenuOpen(false);
  }

  function toggleGroup(id: string) {
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function changeGroup(action: "create" | "rename" | "delete" | "move", name = "", id: string | null = null) {
    if (groupBusyRef.current || labelManagerBusy) return;
    groupBusyRef.current = true;
    setGroupBusy(true);
    setGroupError("");
    setMovedLabelCount(null);
    try {
      if (action === "move") {
        const detail = await api<LabelDetail>("/api/labels/group", { method: "PATCH", body: JSON.stringify({ name, group_id: id }) });
        setLabelDetails((current) => [...current.filter((item) => labelKey(item.name) !== labelKey(detail.name)), detail]);
      } else if (action === "delete") {
        await api(`/api/label-groups/${id}`, { method: "DELETE" });
        setLabelGroups((current) => current.filter((group) => group.id !== id));
        setLabelDetails((current) => current.map((item) => item.group_id === id ? { ...item, group_id: null } : item));
        setDestinationGroup((current) => current === id ? "" : current);
        setGroupDeleteId(null);
      } else {
        const normalized = normalizedLabelName(name);
        if (!normalized) throw new Error("グループ名は1〜100文字で入力してください。");
        const { group } = await api<{ group: LabelGroup }>(action === "create" ? "/api/label-groups" : `/api/label-groups/${id}`, {
          method: action === "create" ? "POST" : "PATCH", body: JSON.stringify({ name: normalized }),
        });
        setLabelGroups((current) => [...current.filter((item) => item.id !== group.id), group]);
        setNewGroupName("");
        setEditingGroup(null);
      }
      reloadList();
    } catch (cause) {
      setGroupError(cause instanceof Error ? cause.message : "グループを更新できませんでした。");
    } finally {
      groupBusyRef.current = false;
      setGroupBusy(false);
    }
  }

  function cancelLabelRename() {
    setEditingLabel(null);
    setRenameName("");
    setRenameError("");
  }

  async function moveSelectedLabels() {
    const names = availableLabels.filter((name) => labelsToDelete.includes(labelKey(name)));
    if (!names.length || groupBusyRef.current || labelManagerBusy || editingLabel !== null || editingGroup !== null) return;
    groupBusyRef.current = true;
    setGroupBusy(true);
    setGroupError("");
    setMovedLabelCount(null);
    try {
      const result = await api<{ labels: LabelDetail[]; moved: number }>("/api/labels/group/batch", {
        method: "PATCH", body: JSON.stringify({ labels: names, group_id: destinationGroup || null }),
      });
      const moved = new Map(result.labels.map((detail) => [labelKey(detail.name), detail]));
      setLabelDetails((current) => current.map((detail) => moved.get(labelKey(detail.name)) ?? detail));
      setLabelsToDelete([]);
      setMovedLabelCount(result.moved);
      reloadList();
    } catch (cause) {
      setGroupError(cause instanceof Error ? cause.message : "ラベルを移動できませんでした。");
    } finally {
      groupBusyRef.current = false;
      setGroupBusy(false);
    }
  }

  async function renameLabel() {
    if (!editingLabel || renamingLabelRef.current || deletingLabels || creatingStandaloneLabel || working || undoing) return;
    const newName = normalizedLabelName(renameName);
    if (!newName) { setRenameError("ラベル名は1〜100文字で入力してください。"); return; }
    const oldKey = labelKey(editingLabel);
    renamingLabelRef.current = true;
    setRenamingLabel(true);
    setRenameError("");
    try {
      const { label } = await api<{ label: string }>("/api/labels", {
        method: "PATCH", body: JSON.stringify({ oldName: editingLabel, newName }),
      });
      const newKey = labelKey(label);
      const replaceLabels = (values: string[]) => [...new Map(values.map((name) => {
        const renamed = [oldKey, newKey].includes(labelKey(name)) ? label : name;
        return [labelKey(renamed), renamed] as const;
      })).values()];
      setAvailableLabels((current) => replaceLabels(current).sort());
      setLabelDetails((current) => current.map((item) => labelKey(item.name) === oldKey ? { ...item, name: label } : item));
      setSelectedLabels(replaceLabels);
      setBulkLabels(replaceLabels);
      setLabelsToDelete((current) => [...new Set(current.map((key) => key === oldKey ? newKey : key))]);
      setLabelFilter((current) => labelKey(current) === oldKey ? label : current);
      if (labelKey(preservedLabelFilterRef.current) === oldKey) preservedLabelFilterRef.current = label;
      setNotes((current) => current.map((note) => ({ ...note, labels: replaceLabels(note.labels) })));
      // A still-visible bulk Undo must restore the renamed label rather than recreate its old name.
      for (const [key, name] of labelRenameAliasesRef.current) {
        if (labelKey(name) === oldKey) labelRenameAliasesRef.current.set(key, label);
      }
      labelRenameAliasesRef.current.set(oldKey, label);
      cancelLabelRename();
      reloadList();
    } catch (cause) {
      setRenameError(cause instanceof Error ? cause.message : "ラベル名を変更できませんでした。");
    } finally {
      renamingLabelRef.current = false;
      setRenamingLabel(false);
    }
  }

  function toggleLabelToDelete(name: string) {
    setMovedLabelCount(null);
    const key = labelKey(name);
    setLabelsToDelete((current) => current.includes(key)
      ? current.filter((selected) => selected !== key)
      : current.length < 50 ? [...current, key] : current);
  }

  async function deleteSelectedLabels() {
    const names = availableLabels.filter((name) => labelsToDelete.includes(labelKey(name)));
    if (!names.length || deletingLabels) return;
    setDeletingLabels(true);
    setLabelDeleteError("");
    try {
      await api<{ deleted: number }>("/api/labels", { method: "DELETE", body: JSON.stringify({ labels: names }) });
      setAvailableLabels((current) => current.filter((name) => !labelsToDelete.includes(labelKey(name))));
      if (labelsToDelete.includes(labelKey(labelFilter))) {
        setLabelFilter("");
        setView("active");
      }
      closeLabelManager();
      reloadList();
    } catch (cause) {
      setLabelDeleteError(cause instanceof Error ? cause.message : "ラベルを削除できませんでした。");
    } finally {
      setDeletingLabels(false);
    }
  }

  function goHome() {
    setDateRange(EMPTY_DATES);
    setView("active");
    setLabelFilter("");
    setSearch("");
    setSearchInput("");
    setMenuOpen(false);
    setSettingsMenuOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function loadSearch(criteria: ListCriteria) {
    setView(criteria.view);
    setSearchInput(criteria.search);
    setSearch(criteria.search);
    setLabelFilter(criteria.label);
    setSortOrder(criteria.sort);
    setDateRange(criteria.dates);
    setMenuOpen(false);
  }

  function captureListAnchor(excludeId?: string | null): ScrollAnchor {
    const headerBottom = document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0;
    const candidates = [...document.querySelectorAll<HTMLElement>(".card[data-note-id]")]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return element.dataset.noteId !== excludeId && rect.bottom > headerBottom && rect.top < window.innerHeight;
      });
    candidates.sort((a, b) => Math.abs(a.getBoundingClientRect().top - headerBottom) - Math.abs(b.getBoundingClientRect().top - headerBottom));
    const card = candidates[0];
    return { id: card?.dataset.noteId ?? null, top: card?.getBoundingClientRect().top ?? 0, scrollY: window.scrollY };
  }

  function reloadList() {
    refreshingRef.current = true;
    checkControllerRef.current?.abort();
    moreControllerRef.current?.abort();
    setReload((value) => value + 1);
  }

  function refreshCurrent() {
    if (refreshingRef.current) return;
    reloadList();
  }

  async function loadMore() {
    if (refreshingRef.current || loadingMoreRef.current || !hasMoreRef.current || pageLoadFailedRef.current) return;
    const controller = new AbortController();
    const generation = listGenerationRef.current;
    const offset = pagesLoadedRef.current * 50;
    checkControllerRef.current?.abort();
    loadingMoreRef.current = true;
    moreControllerRef.current = controller;
    setLoadingMore(true);
    setMoreError("");
    try {
      const query = listParams(view, search, labelFilter, sortOrder, dateRange);
      query.set("offset", String(offset));
      if (revisionRef.current !== null) query.set("revision", String(revisionRef.current));
      const data = await api<NoteList>(`/api/notes?${query}`, { signal: controller.signal });
      if (controller.signal.aborted || generation !== listGenerationRef.current) return;
      if (revisionRef.current !== null && data.revision !== revisionRef.current) { reloadList(); return; }
      const ids = new Set(notesRef.current.map((note) => note.id));
      const added = data.notes.filter((note) => !ids.has(note.id));
      notesRef.current = [...notesRef.current, ...added];
      pagesLoadedRef.current++;
      hasMoreRef.current = data.hasMore && added.length > 0;
      setNotes(notesRef.current);
      setHasMore(hasMoreRef.current);
    } catch (cause) {
      if (!controller.signal.aborted && generation === listGenerationRef.current) {
        if (listChanged(cause)) { reloadList(); return; }
        pageLoadFailedRef.current = true;
        setMoreError(cause instanceof Error ? cause.message : "読み込みに失敗しました。");
      }
    } finally {
      if (moreControllerRef.current === controller) {
        moreControllerRef.current = null;
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || working) return;
    setWorking(true);
    setError("");
    try {
      const images = pendingImagesRef.current;
      const title = !editingId && !draft.title.trim() && !draft.body.trim() && !draft.url.trim()
        && !draft.checklist.some((item) => item.text.trim()) && images.length
        ? images[0].file.name.replace(/\.[^.]+$/, "") || "画像メモ" : draft.title;
      const input = { ...draft, title, labels: selectedLabels };
      const body = JSON.stringify(input);
      if (!editingId && createAttemptRef.current?.body !== body) {
        createAttemptRef.current = { body, key: crypto.randomUUID() };
      }
      const { note } = editingId
        ? await api<{ note: Note }>(`/api/notes/${editingId}`, { method: "PATCH", body: JSON.stringify({ ...input, expected_updated_at: editorVersionRef.current }) })
        : await api<{ note: Note }>("/api/notes", { method: "POST", body, headers: { "Idempotency-Key": createAttemptRef.current!.key } });
      setDraft((current) => current ? { ...current, card_image: note.card_image } : current);
      setEditorPreviewImage(note.preview_image);
      editorVersionRef.current = note.updated_at;
      setEditorDates({ created_at: note.created_at, updated_at: note.updated_at });
      editorBaselineRef.current = JSON.stringify({ draft: { ...draft, title, card_image: note.card_image }, labels: selectedLabels });
      if (!editingId) {
        setEditingId(note.id);
        setDraft((current) => current ? { ...current, title } : current);
      }
      const failed: PendingImage[] = [];
      for (const image of images) {
        try {
          const { attachment } = await api<{ attachment: Attachment }>(`/api/notes/${note.id}/attachments`, {
            method: "POST", body: image.file,
            headers: { "Content-Type": image.file.type, "X-File-Name": encodeURIComponent(image.file.name), "Idempotency-Key": image.id },
          });
          setEditorAttachments((current) => [...current, attachment]);
          URL.revokeObjectURL(image.previewUrl);
        } catch {
          failed.push(image);
        }
      }
      pendingImagesRef.current = failed;
      setPendingImages(failed);
      scrollAnchorRef.current = captureListAnchor(editingId);
      reloadList();
      if (failed.length) {
        setError(`メモは保存しました。画像のアップロードに失敗: ${failed.map((item) => item.file.name).join("、")}。保存を押すと再試行できます。`);
      } else {
        closeEditor();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存に失敗しました。");
    } finally {
      setWorking(false);
    }
  }

  async function updateFlag(note: Note, field: "pinned" | "archived") {
    if (working) return;
    const pinAnchor = field === "pinned" ? captureListAnchor(note.id) : null;
    const undoPin = field === "pinned" && note.pinned;
    setWorking(true);
    setError("");
    if (field === "archived" || undoPin) setUndoAction(null);
    try {
      await api(`/api/notes/${note.id}`, { method: "PATCH", body: JSON.stringify({ [field]: !note[field] }) });
      if (pinAnchor) scrollAnchorRef.current = pinAnchor;
      reloadList();
      if (field === "archived") {
        setUndoAction({
          message: note.archived ? "アーカイブから戻しました。" : "アーカイブしました。",
          undo: async () => {
            await api(`/api/notes/${note.id}`, { method: "PATCH", body: JSON.stringify({ archived: note.archived }) });
          },
        });
      } else if (undoPin) {
        setUndoAction({
          message: "ピンを解除しました。",
          undo: async () => {
            const anchor = captureListAnchor(note.id);
            await api(`/api/notes/${note.id}`, { method: "PATCH", body: JSON.stringify({ pinned: true }) });
            scrollAnchorRef.current = anchor;
          },
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "更新に失敗しました。");
    } finally {
      setWorking(false);
    }
  }

  async function moveCardToTrash(note: Note) {
    if (working) return;
    setWorking(true);
    setError("");
    setUndoAction(null);
    try {
      await api(`/api/notes/${note.id}`, { method: "DELETE" });
      reloadList();
      setUndoAction({
        message: "ゴミ箱に移動しました。",
        undo: async () => { await api(`/api/notes/${note.id}/restore`, { method: "POST" }); },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "削除に失敗しました。");
    } finally {
      setWorking(false);
    }
  }

  async function undoLastAction() {
    if (!undoAction?.undo || working || undoingRef.current) return;
    undoingRef.current = true;
    setUndoing(true);
    setWorking(true);
    setError("");
    try {
      await undoAction.undo();
      reloadList();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "取り消しに失敗しました。");
    } finally {
      setUndoAction(null);
      undoingRef.current = false;
      setUndoing(false);
      setWorking(false);
    }
  }

  function endSelection() {
    setSelecting(false);
    setSelectedNoteIds(new Set());
    setBulkLabelsOpen(false);
  }

  function toggleNoteSelection(id: string) {
    if (working) return;
    setSelectedNoteIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function runBulk(operation: BulkOperation, labels: string[] = []) {
    const ids = notes.filter((note) => selectedNoteIds.has(note.id)
      && (operation !== "archive" || !note.archived)
      && (operation !== "unarchive" || note.archived)).map((note) => note.id);
    if (!ids.length || working || bulkWorkingRef.current) return;
    if (operation === "permanent" && !window.confirm(t("選択した{0}件を完全に削除しますか？\nこの操作は元に戻せません。", { 0: countFormat.format(ids.length) }))) return;
    const removedLabel = labelFilter;
    const messages: Record<BulkOperation, string> = {
      archive: "アーカイブしました。", unarchive: "メモに戻しました。", trash: "ゴミ箱に移動しました。",
      restore: "復元しました。", permanent: "完全削除しました。", addLabels: "ラベルを追加しました。",
      removeLabel: `「${removedLabel}」を外しました。`,
    };
    bulkWorkingRef.current = true;
    setWorking(true);
    setError("");
    setBulkResult(null);
    setUndoAction(null);
    labelRenameAliasesRef.current.clear();
    const succeeded: Note[] = [];
    let failed = 0;
    const failures: string[] = [];
    try {
      if (operation === "addLabels") {
        const { labels: existing } = await api<{ labels: string[] }>("/api/labels");
        if (!labels.length || labels.some((label) => !existing.some((name) => labelKey(name) === labelKey(label)))) {
          throw new Error("追加する既存ラベルを選び直してください。");
        }
      }
      if (labelFilter) preservedLabelFilterRef.current = labelFilter;
      for (const id of ids) {
        try {
          const { note } = await api<{ note: Note }>(`/api/notes/${id}`);
          if ((operation === "archive" && note.archived) || (operation === "unarchive" && !note.archived)) continue;
          if (operation === "trash" || operation === "permanent") {
            await api(`/api/notes/${id}${operation === "permanent" ? "/permanent" : ""}`, { method: "DELETE" });
          } else if (operation === "restore") {
            await api(`/api/notes/${id}/restore`, { method: "POST" });
          } else {
            let changes: { archived: boolean } | { labels: string[] };
            if (operation === "archive" || operation === "unarchive") {
              changes = { archived: operation === "archive" };
            } else if (operation === "removeLabel") {
              changes = { labels: note.labels.filter((label) => labelKey(label) !== labelKey(removedLabel)) };
            } else {
              const merged = [...note.labels];
              for (const label of labels) {
                if (!merged.some((name) => labelKey(name) === labelKey(label))) merged.push(label);
              }
              if (merged.length > 50) throw new Error("1メモのラベルは50件までです。");
              changes = { labels: merged };
            }
            await api(`/api/notes/${id}`, { method: "PATCH", body: JSON.stringify(changes) });
          }
          succeeded.push(note);
        } catch (cause) {
          failed++;
          if (failures.length < 3) failures.push(cause instanceof Error ? cause.message : "処理に失敗しました。");
        }
      }
    } catch (cause) {
      failed = ids.length;
      failures.push(cause instanceof Error ? cause.message : "処理に失敗しました。");
    } finally {
      bulkWorkingRef.current = false;
      setWorking(false);
    }
    const message = formatMessage("{0}件: {1}", { 0: countFormat.format(succeeded.length), 1: messages[operation] });
    setBulkResult({ message: `成功 ${succeeded.length}件 / 失敗 ${failed}件${failed ? `：${[...new Set(failures)].join("、")}` : ""}`, failed });
    endSelection();
    reloadList();
    if (!succeeded.length) return;
    setUndoAction(operation === "permanent" ? { message } : {
      message,
      undo: async () => {
        bulkWorkingRef.current = true;
        let undone = 0;
        let undoFailed = 0;
        try {
          for (const note of succeeded) {
            try {
              if (operation === "trash") {
                await api(`/api/notes/${note.id}/restore`, { method: "POST" });
                await api(`/api/notes/${note.id}`, { method: "PATCH", body: JSON.stringify({ archived: note.archived }) });
              } else if (operation === "restore") {
                await api(`/api/notes/${note.id}`, { method: "DELETE", body: JSON.stringify({ deleted_at: note.deleted_at }) });
              } else {
                await api(`/api/notes/${note.id}`, { method: "PATCH", body: JSON.stringify(
                  operation === "archive" || operation === "unarchive" ? { archived: note.archived }
                    : { labels: note.labels.map((name) => labelRenameAliasesRef.current.get(labelKey(name)) ?? name) },
                ) });
              }
              undone++;
            } catch { undoFailed++; }
          }
        } finally { bulkWorkingRef.current = false; }
        setBulkResult({ message: `取り消し成功 ${undone}件 / 失敗 ${undoFailed}件`, failed: undoFailed });
      },
    });
  }

  async function remove() {
    if (!editingId || working || !window.confirm(t("このメモをゴミ箱に移動しますか？"))) return;
    setWorking(true);
    setError("");
    try {
      await api(`/api/notes/${editingId}`, { method: "DELETE" });
      closeEditor();
      reloadList();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "削除に失敗しました。");
    } finally {
      setWorking(false);
    }
  }

  async function restore(note: Note) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      await api(`/api/notes/${note.id}/restore`, { method: "POST" });
      reloadList();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "復元に失敗しました。");
    } finally {
      setWorking(false);
    }
  }

  async function permanentlyRemove(note: Note) {
    if (working || !window.confirm(t("このメモと添付画像を完全に削除しますか？元に戻せません。"))) return;
    setWorking(true);
    setError("");
    try {
      await api(`/api/notes/${note.id}/permanent`, { method: "DELETE" });
      reloadList();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "完全削除に失敗しました。");
    } finally {
      setWorking(false);
    }
  }

  async function clearTrash() {
    if (working || importing || exporting) return;
    setWorking(true);
    setError("");
    try {
      const current = await api<SidebarCounts>("/api/counts");
      setCounts(current);
      if (!current.views.trash || !window.confirm(t("ゴミ箱内の{0}件のメモを完全に削除しますか？\nこの操作は取り消せません。", { 0: countFormat.format(current.views.trash) }))) return;
      setUndoAction(null);
      const result = await api<{ deleted: number; failed: number }>("/api/trash", { method: "DELETE" });
      endSelection();
      setBulkResult(null);
      reloadList();
      if (result.failed) setBulkResult({ message: `${result.deleted}件を完全削除しました。${result.failed}件の削除に失敗しました。残ったメモは再試行できます。`, failed: result.failed });
      else setUndoAction({ message: "ゴミ箱を空にしました。" });
    } catch (cause) {
      // 応答が途切れた場合も、削除できた分を再取得して反映する。
      reloadList();
      setBulkResult({ message: cause instanceof Error ? cause.message : "ゴミ箱を空にできませんでした。", failed: 1 });
    } finally {
      setWorking(false);
    }
  }

  function queueImages(files: File[]) {
    if (working || !files.length) return;
    const valid: PendingImage[] = [];
    const invalid: string[] = [];
    for (const original of files) {
      if (!IMAGE_TYPES.includes(original.type)) {
        invalid.push(`${original.name || "画像"}: JPEG・PNG・WebP・GIF・AVIF のみ対応しています。`);
      } else if (!original.size || original.size > MAX_IMAGE_BYTES) {
        invalid.push(`${original.name || "画像"}: 1枚20MB以下にしてください。`);
      } else {
        const file = original.name ? original : new File([original], `貼り付け画像-${Date.now()}.${IMAGE_EXTENSIONS[original.type]}`, { type: original.type });
        valid.push({ id: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file) });
      }
    }
    if (valid.length) {
      pendingImagesRef.current = [...pendingImagesRef.current, ...valid];
      setPendingImages(pendingImagesRef.current);
    }
    setError(invalid.join(" "));
  }

  function addImages(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    queueImages(files);
  }

  function pasteImages(event: ClipboardEvent<HTMLFormElement>) {
    const files = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile()).filter((file): file is File => file !== null);
    if (!files.length) return;
    event.preventDefault();
    queueImages(files);
  }

  function dropImages(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDraggingImage(false);
    queueImages(Array.from(event.dataTransfer.files));
  }

  function removePendingImage(id: string) {
    const removed = pendingImagesRef.current.find((item) => item.id === id);
    if (removed) URL.revokeObjectURL(removed.previewUrl);
    pendingImagesRef.current = pendingImagesRef.current.filter((item) => item.id !== id);
    setPendingImages(pendingImagesRef.current);
  }

  async function removeImage(attachment: Attachment) {
    if (!editingId || working || !window.confirm(t("この画像を削除しますか？"))) return;
    setWorking(true);
    setError("");
    try {
      const deleted = await api<{ previous_updated_at: string; updated_at: string }>(`/api/notes/${editingId}/attachments/${attachment.id}`, { method: "DELETE" });
      if (deleted.updated_at && editorVersionRef.current === deleted.previous_updated_at) {
        editorVersionRef.current = deleted.updated_at;
        setEditorDates((current) => current ? { ...current, updated_at: deleted.updated_at } : current);
      }
      setEditorAttachments((current) => current.filter((item) => item.id !== attachment.id));
      setDraft((current) => current?.card_image === `attachment:${attachment.id}` ? { ...current, card_image: "auto" } : current);
      setNotes((current) => current.map((note) => note.id === editingId
        ? { ...note, card_image: note.card_image === `attachment:${attachment.id}` ? "auto" : note.card_image,
          attachments: note.attachments.filter((item) => item.id !== attachment.id) }
        : note));
      reloadList();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "画像の削除に失敗しました。");
    } finally {
      setWorking(false);
    }
  }

  async function importZip(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || importing || exporting) return;
    setImporting(true);
    setImportMessage("ZIPを解析中…");
    setImportProgress(null);
    let extracted: KeepZipResult | null = null;
    try {
      const { readKeepZip } = await import("./keepImport");
      extracted = await readKeepZip(file);
      const progress: ImportProgress = {
        notes: { done: extracted.failed + extracted.skipped, total: extracted.total,
          success: 0, trashed: 0, failed: extracted.failed, skipped: extracted.skipped },
        attachments: { done: 0, total: extracted.attachmentTotal, success: 0, failed: 0, skipped: 0 },
      };
      setImportProgress({ notes: { ...progress.notes }, attachments: { ...progress.attachments } });
      setImportMessage("インポート中…");
      for (const record of extracted.notes) {
        let noteId: string | null = null;
        try {
          const { note } = await api<{ note: Note }>("/api/import/keep", {
            method: "POST", body: JSON.stringify({ ...record.note, isTrashed: record.trashed }),
          });
          noteId = note.id;
          progress.notes.success += 1;
          if (record.trashed) progress.notes.trashed += 1;
        } catch {
          progress.notes.failed += 1;
        }
        if (noteId) {
          for (const reference of record.attachments) {
            try {
              const attachment = await extracted.readAttachment(record.sourcePath, reference);
              if (!attachment) progress.attachments.skipped += 1;
              else {
                await api(`/api/notes/${noteId}/attachments`, {
                  method: "POST",
                  body: attachment.blob,
                  headers: { "Content-Type": attachment.mime, "X-File-Name": encodeURIComponent(attachment.filename) },
                });
                progress.attachments.success += 1;
              }
            } catch {
              progress.attachments.failed += 1;
            }
            progress.attachments.done += 1;
            setImportProgress({ notes: { ...progress.notes }, attachments: { ...progress.attachments } });
          }
        } else {
          progress.attachments.skipped += record.attachments.length;
          progress.attachments.done += record.attachments.length;
        }
        progress.notes.done += 1;
        setImportProgress({ notes: { ...progress.notes }, attachments: { ...progress.attachments } });
      }
      setImportMessage("インポート完了");
      reloadList();
    } catch (cause) {
      setImportMessage(cause instanceof Error ? cause.message : "インポートに失敗しました。");
    } finally {
      try {
        if (extracted) await extracted.close();
      } catch {
        // 読み取りは終わっているため、画面の操作を戻す。
      }
      setImporting(false);
    }
  }

  async function exportAll() {
    if (exporting || importing) return;
    setExporting(true);
    setExportProgress(null);
    setExportResult(null);
    setExportMessage("");
    const filename = backupFileName();
    let fileStream: WritableStream<Uint8Array> | null = null;
    try {
      type SaveHandle = { createWritable: () => Promise<WritableStream<Uint8Array>> };
      const picker = (window as Window & { showSaveFilePicker?: (options: {
        suggestedName: string; types: { description: string; accept: Record<string, string[]> }[];
      }) => Promise<SaveHandle> }).showSaveFilePicker;
      if (picker) {
        const handle = await picker.call(window, { suggestedName: filename,
          types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] });
        fileStream = await handle.createWritable();
      }
      // Open the picker above before awaiting any code download.
      const { createBackup } = await import("./exportBackup");
      const result = await createBackup(fileStream, setExportProgress);
      if (result.blob) {
        const url = URL.createObjectURL(result.blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      setExportResult(result);
      const record: LastBackup = { at: new Date().toISOString(), notes: result.notes,
        attachmentsFailed: result.attachmentsFailed, method: result.blob ? "download" : "file" };
      setLastBackup(record);
      try { localStorage.setItem(LAST_BACKUP_SETTING, JSON.stringify(record)); setBackupRecordError(false); }
      catch { setBackupRecordError(true); }
      setExportMessage("エクスポート完了");
    } catch (cause) {
      if (fileStream) {
        try { await fileStream.abort(cause); } catch { /* ファイルが既に閉じている場合は何もしない。 */ }
      }
      if (!(cause instanceof Error && cause.name === "AbortError")) {
        setExportMessage(cause instanceof Error ? cause.message : "エクスポートに失敗しました。");
      }
    } finally {
      setExporting(false);
    }
  }

  const labelOptions = [...availableLabels, ...selectedLabels].filter((name, index, all) =>
    all.findIndex((candidate) => labelKey(candidate) === labelKey(name)) === index);
  const deleteLabelNames = availableLabels.filter((name) => labelsToDelete.includes(labelKey(name)));
  const labelManagerBusy = deletingLabels || creatingStandaloneLabel || renamingLabel || groupBusy || working || undoing;
  const viewerImages: ViewerImage[] = editorAttachments.filter((attachment) => IMAGE_TYPES.includes(attachment.mime_type))
    .map(({ id, url, filename }) => ({ id, url, filename, kind: "attachment" }));
  if (editorPreviewImage) viewerImages.push({ id: "link-preview", url: editorPreviewImage, filename: t("サムネイル"), kind: "preview" });
  const pinnedNotes = notes.filter((note) => note.pinned);
  const otherNotes = notes.filter((note) => !note.pinned);
  const selectedActiveCount = notes.filter((note) => selectedNoteIds.has(note.id) && !note.archived).length;
  const selectedArchivedCount = notes.filter((note) => selectedNoteIds.has(note.id) && note.archived).length;

  function renderNoteCard(note: Note) {
    const visiblePreview = richLinkPreview ? mergeLinkPreview(note, previews[note.url]) : null;
    const cardImage = resolveCardImage(note, visiblePreview);
    const contentImage = cardImage?.kind === "preview" && note.url && visiblePreview ? null : cardImage;
    const remainingDays = view === "trash" ? trashRemainingDays(note.deleted_at) : null;
    const createdDate = formatTimestamp(note.created_at, cardDateFormat);
    const updatedDate = formatTimestamp(note.updated_at, cardDateFormat);
    const selected = selectedNoteIds.has(note.id);
    return (
      <article className={`card${selected ? " selected-card" : ""}`} data-color={note.color} data-note-id={note.id} key={note.id}
        onClick={selecting ? () => toggleNoteSelection(note.id) : undefined}>
        {selecting && <button type="button" className="card-select" aria-label={t(selected ? "{0}の選択を解除" : "{0}を選択", { 0: note.title || t("無題のメモ") })}
          aria-pressed={selected} disabled={working} onClick={(event) => { event.stopPropagation(); toggleNoteSelection(note.id); }}>{selected ? "✓" : ""}</button>}
        {view === "trash" || selecting
          ? <div className="card-content">{notePreview(note, cardShowTitle, cardShowBody, Boolean(labelFilter), contentImage, t)}</div>
          : <button className="card-content" onClick={() => openEditor(note)} aria-label={t("{0}を編集", { 0: note.title || t("無題のメモ") })}>{notePreview(note, cardShowTitle, cardShowBody, Boolean(labelFilter), contentImage, t)}</button>}
        {note.url && (visiblePreview
          ? <a className="link-preview" href={note.url} target="_blank" rel="noopener noreferrer"
              tabIndex={selecting ? -1 : undefined} onClick={selecting ? (event) => event.preventDefault() : undefined}
              onAuxClick={selecting ? (event) => event.preventDefault() : undefined}>
              {cardImage?.kind === "preview" && <span className="link-preview-photo">
                <img src={cardImage.url} alt="" loading="lazy" referrerPolicy="no-referrer" />
                {cardImage.extra > 0 && <span className="photo-count">+{cardImage.extra}</span>}
              </span>}
              <span className="link-preview-details">
                <strong>{displayLinkTitle(visiblePreview, note.title)}</strong>
                <small>{visiblePreview.hostname}</small>
                {visiblePreview.description && <span>{visiblePreview.description}</span>}
              </span>
            </a>
          : <a className="note-link" href={note.url} target="_blank" rel="noopener noreferrer"
              tabIndex={selecting ? -1 : undefined} onClick={selecting ? (event) => event.preventDefault() : undefined}
              onAuxClick={selecting ? (event) => event.preventDefault() : undefined}>{note.url}</a>)}
        {remainingDays !== null && <p className="trash-countdown">
          {remainingDays > 0 ? t("完全削除まで あと{0}日", { 0: countFormat.format(remainingDays) }) : t("まもなく完全削除")}
        </p>}
        {(createdDate || updatedDate) && <p className="card-dates">
          {createdDate && <span className="card-created">{t("作成")} <time dateTime={note.created_at}>{createdDate}</time></span>}
          {updatedDate && <time className="card-updated" dateTime={note.updated_at}>{t("更新 {0}", { 0: updatedDate })}</time>}
        </p>}
        {!selecting && <div className="card-actions">
          <button type="button" onClick={() => setReadingNote(note)} aria-label={t("{0}を読む", { 0: note.title || t("無題のメモ") })}>{t("読む")}</button>
          {view === "trash" ? <>
            <button disabled={working} onClick={() => restore(note)}>{t("復元")}</button>
            <button className="danger" disabled={working} onClick={() => permanentlyRemove(note)}>{t("完全削除")}</button>
          </> : <>
            <button disabled={working} onClick={() => updateFlag(note, "pinned")}>{note.pinned ? t("ピン解除") : t("ピン留め")}</button>
            <button disabled={working} onClick={() => updateFlag(note, "archived")}>{note.archived ? t("戻す") : t("アーカイブ")}</button>
            {note.archived && <button className="trash-action" disabled={working} onClick={() => moveCardToTrash(note)}>{t("ゴミ箱")}</button>}
          </>}
        </div>}
      </article>
    );
  }

  return (
    <main className={`app${selecting ? " selecting" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <button type="button" className="menu-toggle" aria-label={t("メニューを開く")} aria-controls="sidebar" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>☰</button>
          <h1><button type="button" className="home-button" onClick={goHome} title={t("メモへ戻る")}>MyKeep</button></h1>
        </div>
        <div className="search-field">
          <label htmlFor="note-search">{t("検索")}</label>
          <div className="search-input-wrap">
            <input id="note-search" ref={searchInputRef} type="search" value={searchInput} maxLength={200} placeholder={t("タイトル・本文・URL")} onCompositionStart={() => setSearchComposing(true)} onCompositionEnd={() => setSearchComposing(false)} onChange={(event) => setSearchInput(event.target.value)} />
            {searchInput.length > 0 && <button type="button" className="search-clear" aria-label={t("検索をクリア")} title={t("検索をクリア")} onClick={() => { setSearchInput(""); setSearch(""); searchInputRef.current?.focus(); }}>×</button>}
          </div>
        </div>
        <div className="header-actions">
          <button type="button" className={`icon-button${selecting ? " active" : ""}`} aria-label={selecting ? t("選択モードを終了") : t("メモを選択")}
            title={selecting ? t("選択を終了") : t("選択")} aria-pressed={selecting} disabled={working || (!selecting && loading)}
            onClick={() => { if (selecting) endSelection(); else { setSelecting(true); setBulkResult(null); } }}>☑</button>
          <button type="button" className="icon-button" aria-label={t("更新")} title={t("更新")} onClick={refreshCurrent}>↻</button>
          <div className="settings-menu-wrap" ref={settingsMenuRef}>
            <button type="button" className="icon-button" aria-label={t("設定メニュー")} title={t("設定")} aria-expanded={settingsMenuOpen} aria-haspopup="menu" onClick={() => setSettingsMenuOpen((open) => !open)}><SettingsIcon /></button>
            {settingsMenuOpen && <div className="settings-dropdown" role="menu">
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); setSettingsOpen(true); }}>{t("設定")}</button>
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); setImportKind(null); setImportOpen(true); }}>{t("インポート")}</button>
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); setExportOpen(true); void exportAll(); }} disabled={exporting || importing}>{t("エクスポート")}</button>
            </div>}
          </div>
          {view !== "trash" && <button type="button" className="primary new-note" aria-label={t("新規メモ")} onClick={() => openEditor()}><span className="new-note-icon">＋</span><span className="new-note-text"> {t("新規メモ")}</span></button>}
        </div>
      </header>

      {menuOpen && <button type="button" className="sidebar-scrim" aria-label={t("メニューを閉じる")} onClick={() => setMenuOpen(false)} />}
      <div className="app-layout">
        <aside id="sidebar" ref={sidebarRef} className={`sidebar${menuOpen ? " open" : ""}`} aria-label={t("サイドバー")}>
          <div className="sidebar-title">MyKeep</div>
          <nav className="sidebar-nav" aria-label={t("メモの表示")}>
            {([
              ["active", "💡", t("メモ")], ["pinned", "📌", t("ピンあり")], ["unpinned", "○", t("ピンなし")],
              ["unlabeled", "🏷", t("ラベルなし")], ["imageless", "▧", t("画像なし")],
              ["archived", "📦", t("アーカイブ")], ["trash", "🗑", t("ゴミ箱")],
            ] as const).map(([itemView, icon, name]) => <button type="button" key={itemView}
              className={view === itemView && !labelFilter ? "selected" : ""}
              aria-current={view === itemView && !labelFilter ? "page" : undefined} onClick={() => selectView(itemView)}>
              <span aria-hidden="true">{icon}</span><span className="nav-name">{name}</span>
              <span className="nav-count">{counts ? countFormat.format(counts.views[itemView]) : "—"}</span>
            </button>)}
          </nav>
          <div className="sidebar-labels">
            <h2>{t("ラベル")}</h2>
            <nav className="sidebar-nav" aria-label={t("ラベル")}>
              <GroupedLabels labels={availableLabels} groups={labelGroups} details={labelDetails} expanded={expandedGroups} onToggle={toggleGroup}
                renderLabel={(name) => <button type="button" className={view === "active" && labelFilter === name ? "selected" : ""} aria-current={view === "active" && labelFilter === name ? "page" : undefined} onClick={() => selectLabel(name)} key={name} title={name}>
                <span aria-hidden="true">🏷</span><span className="nav-name">{name}</span>
                <span className="nav-count">{counts ? countFormat.format(Object.hasOwn(counts.labels, name) ? counts.labels[name] : 0) : "—"}</span>
              </button>} />
              <button type="button" onClick={openLabelManager}><SettingsIcon />{t("ラベル整理")}</button>
            </nav>
          </div>
        </aside>
        <div className="main-content" ref={mainContentRef}>
      {(pullDistance > 0 || pullRefreshing) && <div className="pull-indicator" role="status" style={{ height: pullRefreshing ? 38 : Math.min(pullDistance, 80) }}>↻ {pullRefreshing ? t("更新中…") : pullDistance >= 70 ? t("離して更新") : t("引っ張って更新")}</div>}
      <div className="list-controls">
        <ListFilters criteria={{ view, search: searchInput, label: labelFilter, sort: sortOrder, dates: dateRange }} onDates={setDateRange} onLoad={loadSearch} />
        <div className="list-toolbar">
          <label htmlFor="note-sort">{t("並び順")}</label>
          <select id="note-sort" aria-label={t("並び順")} value={sortOrder} onChange={(event) => setSortOrder(event.target.value as NoteSort)}>
            <option value="updated_desc">{t("更新日時（新しい順）")}</option>
            <option value="updated_asc">{t("更新日時（古い順）")}</option>
            <option value="created_desc">{t("作成日時（新しい順）")}</option>
            <option value="created_asc">{t("作成日時（古い順）")}</option>
          </select>
        </div>
      </div>
      {view === "trash" && <div className="trash-header">
        <p>{t("ゴミ箱内のメモは30日後に削除されます。")}</p>
        <button type="button" className="danger" disabled={working || importing || exporting || !counts?.views.trash} onClick={() => void clearTrash()}>{t("ゴミ箱を空にする")}</button>
      </div>}
      {bulkResult && <p className={bulkResult.failed ? "error" : "bulk-result"} role={bulkResult.failed ? "alert" : "status"}>{uiMessage(bulkResult.message)}</p>}
      {error && !draft && <p className="error" role="alert">{uiMessage(error)}</p>}
      {!loading && notes.length === 0 && <p className="empty">{search.trim() || labelFilter || dateRange.from || dateRange.to ? t("該当するメモはありません。") : view === "active" ? t("メモはまだありません。") : view === "pinned" ? t("ピンありのメモはありません。") : view === "unpinned" ? t("ピンなしのメモはありません。") : view === "unlabeled" ? t("ラベルなしのメモはありません。") : view === "imageless" ? t("画像なしのメモはありません。") : view === "archived" ? t("アーカイブはありません。") : t("ゴミ箱は空です。")}</p>}

      {view === "trash" ? (
        <section className="grid" aria-label={t("ゴミ箱一覧")}>{notes.map(renderNoteCard)}</section>
      ) : <>
        {pinnedNotes.length > 0 && <section className="grid" aria-label={t("ピン留めメモ")}>{pinnedNotes.map(renderNoteCard)}</section>}
        {pinnedNotes.length > 0 && otherNotes.length > 0 && <div className="note-section-separator" aria-hidden="true" />}
        {otherNotes.length > 0 && <section className="grid" aria-label={view === "active" ? t("メモ一覧") : view === "unpinned" ? t("ピンなしメモ一覧") : view === "unlabeled" ? t("ラベルなしメモ一覧") : view === "imageless" ? t("画像なしメモ一覧") : t("アーカイブ一覧")}>{otherNotes.map(renderNoteCard)}</section>}
      </>}

      {(loading || loadingMore) && <p className="status">{t("読み込み中…")}</p>}
      {moreError && <div className="status">
        <p className="error" role="alert">{uiMessage(moreError)}</p>
        <button type="button" className="primary" disabled={loading || loadingMore} onClick={() => {
          pageLoadFailedRef.current = false;
          void loadMore();
        }}>{t("続きを再試行")}</button>
      </div>}
      <div className="list-sentinel" ref={sentinelRef} aria-hidden="true" />
        </div>
      </div>

      {selecting && <section className="bulk-toolbar" aria-label={t("一括操作")}>
        <div className="bulk-selection-controls">
          <strong aria-live="polite">{t("{0}件選択", { 0: countFormat.format(selectedNoteIds.size) })}</strong>
          <button type="button" disabled={working || loading} onClick={() => setSelectedNoteIds(new Set(notes.map((note) => note.id)))}>{t("全選択")}</button>
          <button type="button" disabled={working || !selectedNoteIds.size} onClick={() => setSelectedNoteIds(new Set())}>{t("全解除")}</button>
          <button type="button" disabled={working} onClick={endSelection}>{t("終了")}</button>
        </div>
        <div className="bulk-operation-controls">
          {view === "trash" ? <>
            <button type="button" disabled={working || !selectedNoteIds.size} onClick={() => void runBulk("restore")}>{t("復元")}</button>
            <button type="button" className="bulk-danger" disabled={working || !selectedNoteIds.size} onClick={() => void runBulk("permanent")}>{t("完全削除")}</button>
          </> : <>
            {view === "active" && labelFilter && <button type="button" disabled={working || !selectedNoteIds.size} onClick={() => void runBulk("removeLabel")}>{t("このラベルを外す")}</button>}
            {labelFilter ? <>
              <button type="button" disabled={working || !selectedActiveCount} onClick={() => void runBulk("archive")}>{t("アーカイブ")}</button>
              <button type="button" disabled={working || !selectedArchivedCount} onClick={() => void runBulk("unarchive")}>{t("メモに戻す")}</button>
            </> : <button type="button" disabled={working || !selectedNoteIds.size} onClick={() => void runBulk(view === "archived" ? "unarchive" : "archive")}>{view === "archived" ? t("メモに戻す") : t("アーカイブ")}</button>}
            <button type="button" disabled={working || !selectedNoteIds.size} onClick={() => { setBulkLabels([]); setBulkLabelsOpen(true); }}>{labelFilter ? t("他のラベルを付ける") : t("ラベル")}</button>
            <button type="button" className="bulk-danger" disabled={working || !selectedNoteIds.size} onClick={() => void runBulk("trash")}>{t("ゴミ箱")}</button>
          </>}
          {working && <span role="status">{t("処理中…")}</span>}
        </div>
      </section>}

      {undoAction && <div className="snackbar" role="status" aria-atomic="true">
        <span>{uiMessage(undoAction.message)}</span>
        {undoAction.undo && <button type="button" disabled={working || undoing} onClick={() => void undoLastAction()}>{t("取り消す")}</button>}
      </div>}

      {bulkLabelsOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !working && !creatingStandaloneLabel) setBulkLabelsOpen(false); }}>
        <section className="utility-modal" role="dialog" aria-modal="true" aria-label={t("一括ラベル追加")}>
          <div className="editor-heading"><h2>{t("ラベルを追加")}</h2><button type="button" className="close" aria-label={t("閉じる")} disabled={working || creatingStandaloneLabel} onClick={() => setBulkLabelsOpen(false)}>×</button></div>
          <LabelCreator disabled={working || creatingStandaloneLabel || bulkLabels.length >= 50} onCreate={(name) => createStandaloneLabel(name, true)} />
          <div className="label-manager-list">
            <GroupedLabels labels={availableLabels} groups={labelGroups} details={labelDetails}
              renderLabel={(name) => <label key={name}><input type="checkbox" checked={bulkLabels.includes(name)} disabled={working || creatingStandaloneLabel || (!bulkLabels.includes(name) && bulkLabels.length >= 50)}
              onChange={() => setBulkLabels((current) => current.includes(name) ? current.filter((label) => label !== name) : [...current, name])} />{name}</label>} />
          </div>
          {!availableLabels.length && <p>{t("登録済みラベルはありません。")}</p>}
          <div className="label-manager-actions">
            <button type="button" className="label-cancel-button" disabled={working || creatingStandaloneLabel} onClick={() => setBulkLabelsOpen(false)}>{t("キャンセル")}</button>
            <button type="button" className="primary" disabled={working || creatingStandaloneLabel || !bulkLabels.length || !selectedNoteIds.size} onClick={() => void runBulk("addLabels", bulkLabels)}>{t("適用")}</button>
          </div>
        </section>
      </div>}

      {settingsOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
        <section className="utility-modal" role="dialog" aria-modal="true" aria-label={t("設定")}>
          <div className="editor-heading"><h2>{t("設定")}</h2><button type="button" className="close" aria-label={t("閉じる")} onClick={() => setSettingsOpen(false)}>×</button></div>
          <label className="setting-row">{t("言語")}
            <select value={language} onChange={(event) => setLanguage(event.target.value === "en" ? "en" : "ja")}>
              <option value="ja">日本語</option><option value="en">English</option>
            </select>
          </label>
          <label className="setting-row"><input type="checkbox" checked={richLinkPreview} onChange={(event) => setRichLinkPreview(event.target.checked)} />{t("リッチリンクプレビュー")}</label>
          <label className="setting-row"><input type="checkbox" checked={cardShowTitle} onChange={(event) => setCardShowTitle(event.target.checked)} />{t("タイトル表示")}</label>
          <label className="setting-row"><input type="checkbox" checked={cardShowBody} onChange={(event) => setCardShowBody(event.target.checked)} />{t("本文表示")}</label>
          <label className="setting-row"><input type="checkbox" checked={darkMode} onChange={(event) => setDarkMode(event.target.checked)} />{t("ダークモード")}</label>
          <PinSettings />
          <label className="setting-row">{t("自動更新間隔")}
            <select value={autoRefreshSeconds} onChange={(event) => {
              setAutoRefreshSeconds(REFRESH_SECONDS.find((seconds) => String(seconds) === event.target.value) ?? 30);
            }}>
              {REFRESH_SECONDS.map((seconds) => <option key={seconds} value={seconds}>{t("{0}秒", { 0: countFormat.format(seconds) })}</option>)}
            </select>
          </label>
          <section className="backup-record" aria-label={t("この端末のバックアップ記録")}>
            <strong>{t("この端末のバックアップ記録")}</strong>
            {lastBackup ? <>
              <p><time dateTime={lastBackup.at}>{formatTimestamp(lastBackup.at, editorDateFormat)}</time><br />
                {lastBackup.method === "file" ? t("ZIPファイルへの書き込み完了") : t("ZIP生成・ダウンロード開始")}</p>
              <p>{t("メモ")}: {countFormat.format(lastBackup.notes)} / {t("添付失敗")}: {countFormat.format(lastBackup.attachmentsFailed)}</p>
              {lastBackup.attachmentsFailed > 0 && <p className="error">{t("取得できなかった添付があります。完全なバックアップではありません。")}</p>}
            </> : <p>{t("このブラウザには記録がありません。")}</p>}
            <small>{t("ファイルが端末に残っているかは確認できません。ダウンロード一覧や保存先も確認してください。")}</small>
            {backupRecordError && <p className="error">{t("バックアップは完了しましたが、このブラウザに日時を保存できませんでした。")}</p>}
          </section>
          <div className="app-version">
            <strong>MyKeep</strong>
            <span>{t("バージョン")} {import.meta.env.VITE_APP_VERSION}</span>
            <span>{t("ビルド")} <code>{import.meta.env.VITE_BUILD_ID}</code></span>
          </div>
        </section>
      </div>}

      {labelManagerOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !labelManagerBusy) closeLabelManager(); }}>
        <section className="utility-modal label-manager-modal" role="dialog" aria-modal="true" aria-label={t("ラベル整理")}>
          <div className="editor-heading"><h2>{t("ラベル整理")}</h2><button type="button" className="close" aria-label={t("閉じる")} onClick={closeLabelManager} disabled={labelManagerBusy}>×</button></div>
          <div className="label-manager-content">
          {!labelDeleteConfirm && !groupDeleteId && <>
            <section className="group-manager" aria-label={t("ラベルグループ")}>
              <h3>{t("ラベルグループ")}</h3>
              <div className="label-rename-row">
                <input aria-label={t("新しいグループ名")} placeholder={t("新しいグループ名")} value={newGroupName} maxLength={100}
                  disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null} onChange={(event) => setNewGroupName(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void changeGroup("create", newGroupName); } }} />
                <button type="button" className="primary" disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null || !newGroupName.trim()}
                  onClick={() => void changeGroup("create", newGroupName)}>{t("グループを作成")}</button>
              </div>
              {[...labelGroups].sort((a, b) => a.name.localeCompare(b.name, locale)).map((group) => <div key={group.id}>
                <div className="group-manager-row">
                  <span>{group.name}</span>
                  <button type="button" aria-label={t("{0}のグループ名を変更", { 0: group.name })} title={t("グループ名を変更")}
                    disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null}
                    onClick={() => { setEditingGroup(group.id); setGroupRenameName(group.name); setGroupError(""); }}>✎</button>
                  <button type="button" aria-label={t("{0}のグループを削除", { 0: group.name })} title={t("グループを削除")}
                    disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null}
                    onClick={() => { setGroupDeleteId(group.id); setGroupError(""); }}>{t("削除")}</button>
                </div>
                {editingGroup === group.id && <div className="label-rename-row">
                  <input ref={groupRenameInputRef} aria-label={t("変更後のグループ名")} value={groupRenameName} maxLength={100} disabled={labelManagerBusy}
                    onChange={(event) => setGroupRenameName(event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void changeGroup("rename", groupRenameName, group.id); } }} />
                  <button type="button" className="primary" disabled={labelManagerBusy || !groupRenameName.trim()} onClick={() => void changeGroup("rename", groupRenameName, group.id)}>{t("保存")}</button>
                  <button type="button" disabled={labelManagerBusy} onClick={() => { setEditingGroup(null); setGroupError(""); }}>{t("キャンセル")}</button>
                </div>}
              </div>)}
            </section>
            <LabelCreator disabled={labelManagerBusy || editingLabel !== null || editingGroup !== null} onCreate={(name) => createStandaloneLabel(name)} />
          </>}
          {groupDeleteId ? <>
            <p>{t("グループ「{0}」を削除しますか？", { 0: labelGroups.find((group) => group.id === groupDeleteId)?.name ?? "" })}</p>
            <p>{t("所属ラベルとメモは削除されません。ラベルはグループなしに戻ります。")}</p>
          </> : labelDeleteConfirm ? <>
            <p>{deleteLabelNames.length <= 3
              ? t("「{0}」を削除しますか？", { 0: deleteLabelNames.join(language === "en" ? "”, “" : "」「") })
              : t("選択した{0}件のラベルを削除しますか？", { 0: countFormat.format(deleteLabelNames.length) })}</p>
            <p>{t("これらのラベルはメモからも外れます。メモ本体は削除されません。")}</p>
          </> : <div className="label-manager-list">
            <GroupedLabels labels={availableLabels} groups={labelGroups} details={labelDetails} renderLabel={(name) => <div className="label-manager-entry" key={labelKey(name)}>
              <div className="label-manager-row">
                <label><input type="checkbox" checked={labelsToDelete.includes(labelKey(name))}
                  disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null || (labelsToDelete.length >= 50 && !labelsToDelete.includes(labelKey(name)))}
                  onChange={() => toggleLabelToDelete(name)} /><span className="label-manager-name" title={name}>{name}</span></label>
                <select className="label-membership" aria-label={t("{0}の所属グループ", { 0: name })}
                  value={labelDetails.find((item) => labelKey(item.name) === labelKey(name))?.group_id ?? ""}
                  disabled={labelManagerBusy || editingLabel !== null || editingGroup !== null}
                  onChange={(event) => void changeGroup("move", name, event.target.value || null)}>
                  <option value="">{t("グループなし")}</option>
                  {[...labelGroups].sort((a, b) => a.name.localeCompare(b.name, locale)).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                </select>
                <button type="button" aria-label={t("{0}のラベル名を変更", { 0: name })} title={t("ラベル名を変更")}
                  disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null}
                  onClick={() => { setEditingLabel(name); setRenameName(name); setRenameError(""); setLabelDeleteError(""); }}>✎</button>
              </div>
              {editingLabel === name && <div className="label-rename-row">
                <input ref={labelRenameInputRef} aria-label={t("変更後のラベル名")} value={renameName} maxLength={100} disabled={labelManagerBusy}
                  onChange={(event) => setRenameName(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void renameLabel(); } }} />
                <button type="button" className="primary" disabled={labelManagerBusy || !renameName.trim()} onClick={() => void renameLabel()}>{t("保存")}</button>
                <button type="button" disabled={labelManagerBusy} onClick={cancelLabelRename}>{t("キャンセル")}</button>
              </div>}
            </div>} />
            {availableLabels.length === 0 && <p>{t("ラベルはありません。")}</p>}
          </div>}
          </div>
          <div className="label-manager-footer">
          {labelDeleteError && <p className="error" role="alert">{uiMessage(labelDeleteError)}</p>}
          {renameError && <p className="error" role="alert">{uiMessage(renameError)}</p>}
          {groupError && <p className="error" role="alert">{uiMessage(groupError)}</p>}
          {movedLabelCount !== null && <p role="status">{t("{0}件のラベルを移動しました。", { 0: countFormat.format(movedLabelCount) })}</p>}
          {!labelDeleteConfirm && !groupDeleteId && <>
            <p>{t("{0}件選択中", { 0: countFormat.format(deleteLabelNames.length) })}</p>
            <div className="label-group-bulk">
              <label>{t("移動先グループ")}
                <select aria-label={t("移動先グループ")} value={destinationGroup} disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null}
                  onChange={(event) => setDestinationGroup(event.target.value)}>
                  <option value="">{t("グループなし")}</option>
                  {[...labelGroups].sort((a, b) => a.name.localeCompare(b.name, locale)).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                </select>
              </label>
              <button type="button" className="label-move-button" disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null || !deleteLabelNames.length}
                onClick={() => void moveSelectedLabels()}>{t("選択したラベルを移動")}</button>
            </div>
          </>}
          <div className="label-manager-actions">
            <button type="button" className="label-cancel-button" onClick={() => groupDeleteId ? setGroupDeleteId(null) : labelDeleteConfirm ? setLabelDeleteConfirm(false) : closeLabelManager()} disabled={labelManagerBusy}>{t("キャンセル")}</button>
            {groupDeleteId ? <button type="button" className="label-delete-button" disabled={labelManagerBusy} onClick={() => void changeGroup("delete", "", groupDeleteId)}>{t("グループを削除")}</button> : labelDeleteConfirm
              ? <button type="button" className="label-delete-button" onClick={() => { void deleteSelectedLabels(); }} disabled={labelManagerBusy || deleteLabelNames.length === 0}>{t("削除")}</button>
              : <button type="button" className="label-delete-button" onClick={() => { setLabelDeleteError(""); setLabelDeleteConfirm(true); }} disabled={labelManagerBusy || editingGroup !== null || editingLabel !== null || deleteLabelNames.length === 0}>{t("選択したラベルを削除")}</button>}
          </div>
          </div>
        </section>
      </div>}

      {importOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !importing) setImportOpen(false); }}>
        <section className="utility-modal" role="dialog" aria-modal="true" aria-label={t("インポート")}>
          <div className="editor-heading"><h2>{t("インポート")}</h2><button type="button" className="close" aria-label={t("閉じる")} onClick={() => setImportOpen(false)} disabled={importing}>×</button></div>
          <div className="import-options">
            <button type="button" aria-pressed={importKind === "keep"} disabled={importing || exporting} onClick={() => setImportKind("keep")}>Google Keep Takeout</button>
            <button type="button" aria-pressed={importKind === "backup"} disabled={importing || exporting} onClick={() => setImportKind("backup")}>{t("MyKeepバックアップから復元")}</button>
          </div>
          {importKind === "backup" && <BackupRestorePanel busy={importing || exporting} onBusy={setImporting} onComplete={reloadList} />}
          {importKind === "keep" && <div className="import-content">
            <h3>{t("Google Keep インポート")}</h3>
            <label>{t("Takeout ZIPを選択")}
              <input type="file" accept=".zip,application/zip" onChange={importZip} disabled={importing || exporting} />
            </label>
            {importMessage && <p role="status">{uiMessage(importMessage)}</p>}
            {importProgress && <p>{t("メモ")}: {countFormat.format(importProgress.notes.done)} / {countFormat.format(importProgress.notes.total)}<br />
              {t("成功")} {countFormat.format(importProgress.notes.success)} / {t("ゴミ箱として取込")} {countFormat.format(importProgress.notes.trashed)} / {t("失敗")} {countFormat.format(importProgress.notes.failed)} / {t("スキップ")} {countFormat.format(importProgress.notes.skipped)}<br />
              {t("画像・添付")}: {countFormat.format(importProgress.attachments.done)} / {countFormat.format(importProgress.attachments.total)}<br />
              {t("成功")} {countFormat.format(importProgress.attachments.success)} / {t("失敗")} {countFormat.format(importProgress.attachments.failed)} / {t("スキップ")} {countFormat.format(importProgress.attachments.skipped)}</p>}
          </div>}
        </section>
      </div>}

      {exportOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !exporting) setExportOpen(false); }}>
        <section className="utility-modal" role="dialog" aria-modal="true" aria-label={t("エクスポート")}>
          <div className="editor-heading"><h2>{t("エクスポート")}</h2><button type="button" className="close" aria-label={t("閉じる")} onClick={() => setExportOpen(false)} disabled={exporting}>×</button></div>
          {exportProgress && exportProgress.stage !== "done" && <p role="status">
            {t("メモ取得")}: {countFormat.format(exportProgress.notesDone)} / {countFormat.format(exportProgress.notesTotal)}<br />
            {t("添付取得")}: {countFormat.format(exportProgress.attachmentsDone)} / {countFormat.format(exportProgress.attachmentsTotal)}<br />
            {exportProgress.stage === "zip" ? t("ZIP作成中...") : exportProgress.stage === "notes" ? t("メモ取得中...") : t("添付取得中...")}
          </p>}
          {exportMessage && <p role="status">{uiMessage(exportMessage)}</p>}
          {exportResult && <p>{t("メモ")}: {countFormat.format(exportResult.notes)} / {t("添付成功")}: {countFormat.format(exportResult.attachmentsSucceeded)} / {t("添付失敗")}: {countFormat.format(exportResult.attachmentsFailed)}</p>}
        </section>
      </div>}

      {readingNote && <NoteReader note={readingNote} onClose={() => setReadingNote(null)} onEdit={() => openEditor(readingNote)} />}
      {draft && (
        <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !working) requestCloseEditor(); }}>
          <form className="editor" data-color={draft.color} onSubmit={save} onPaste={pasteImages} aria-label={editingId ? t("メモを編集") : t("新規メモ")}>
            <div className="editor-heading">
              <h2>{editingId ? t("メモを編集") : t("新規メモ")}</h2>
              <button type="button" className="close" onClick={requestCloseEditor} disabled={working} aria-label={t("閉じる")}>×</button>
            </div>
            {editorDates && <div className="editor-dates">
              <div><span>{t("作成日時")}</span><time dateTime={editorDates.created_at}>{formatTimestamp(editorDates.created_at, editorDateFormat)}</time></div>
              <div><span>{t("更新日時")}</span><time dateTime={editorDates.updated_at}>{formatTimestamp(editorDates.updated_at, editorDateFormat)}</time></div>
            </div>}
            {error && <p className="error" role="alert">{uiMessage(error)}</p>}
            <label>{t("タイトル")}<input value={draft.title} maxLength={300} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
            <label>{t("本文")}<textarea value={draft.body} maxLength={100000} rows={3} onChange={(event) => setDraft({ ...draft, body: event.target.value })} /></label>
            <section className="checklist-editor" aria-label={t("チェックリスト")}>
              <div className="section-heading"><strong>{t("チェックリスト")}</strong>
                <button type="button" onClick={() => setDraft({ ...draft, checklist: [...draft.checklist, { text: "", checked: false }] })} disabled={draft.checklist.length >= 500}>{t("＋ 項目を追加")}</button>
              </div>
              {draft.checklist.map((item, index) => <div className="checklist-row" key={index}>
                <input type="checkbox" checked={item.checked} aria-label={t("{0}番目の項目をチェック", { 0: index + 1 })}
                  onChange={(event) => setDraft({ ...draft, checklist: draft.checklist.map((entry, position) => position === index ? { ...entry, checked: event.target.checked } : entry) })} />
                <input value={item.text} maxLength={10000} aria-label={t("{0}番目の項目", { 0: index + 1 })} placeholder={t("項目")}
                  onChange={(event) => setDraft({ ...draft, checklist: draft.checklist.map((entry, position) => position === index ? { ...entry, text: event.target.value } : entry) })} />
                <button type="button" aria-label={t("{0}番目の項目を削除", { 0: index + 1 })}
                  onClick={() => setDraft({ ...draft, checklist: draft.checklist.filter((_, position) => position !== index) })}>{t("削除")}</button>
              </div>)}
            </section>
            <section className="editor-labels" aria-label={t("ラベル")}>
              <strong>{t("ラベル")}</strong>
              <div className="label-picker" ref={labelMenuRef}>
                <button type="button" className="label-picker-toggle" aria-expanded={labelMenuOpen} aria-controls="editor-label-options"
                  onClick={() => setLabelMenuOpen((open) => !open)}>{t("ラベルを選択")} <span aria-hidden="true">▾</span></button>
                {labelMenuOpen && <div className="label-picker-menu" id="editor-label-options">
                  <button type="button" className="create-label-button" onClick={() => setCreatingLabel((current) => !current)}>{t("＋ 新規ラベルを作成")}</button>
                  {creatingLabel && <div className="new-label-row">
                    <input aria-label={t("新しいラベル")} placeholder={t("新しいラベル")} value={newLabelName} maxLength={100}
                      onChange={(event) => setNewLabelName(event.target.value)}
                      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addNewLabel(); } }} />
                    <button type="button" onClick={addNewLabel}>{t("追加")}</button>
                  </div>}
                  <div className="label-options">
                    <GroupedLabels labels={labelOptions} groups={labelGroups} details={labelDetails} renderLabel={(name) => <label key={labelKey(name)}>
                      <input type="checkbox" checked={selectedLabels.some((label) => labelKey(label) === labelKey(name))}
                        onChange={() => toggleLabel(name)} />{name}
                    </label>} />
                  </div>
                </div>}
              </div>
              {selectedLabels.length > 0 && <div className="selected-labels">
                {selectedLabels.map((name) => <span className="selected-label" key={labelKey(name)}>{name}
                  <button type="button" aria-label={t("{0}を解除", { 0: name })} onClick={() => toggleLabel(name)}>×</button>
                </span>)}
              </div>}
            </section>
            <label>URL<input type="url" value={draft.url} maxLength={2000} placeholder="https://" onChange={(event) => setDraft({ ...draft, url: event.target.value })} /></label>
            <div className="editor-options">
              <label className="editor-color">{t("色")}<select aria-label={t("メモの色")} value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.target.value as NoteColor })}>
              {NOTE_COLORS.map((color) => <option value={color} key={color}>{COLOR_LABELS[color]}</option>)}
            </select></label>
              <label><input type="checkbox" checked={draft.pinned} onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })} /> {t("ピン留め")}</label>
              <label><input type="checkbox" checked={draft.archived} onChange={(event) => setDraft({ ...draft, archived: event.target.checked })} /> {t("アーカイブ")}</label>
            </div>
            <section className="image-section" aria-label={t("添付ファイル")}>
              <strong>{t("画像を追加")}</strong>
              <div className={`image-dropzone${draggingImage ? " dragging" : ""}`}
                onDragEnter={(event) => { if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); setDraggingImage(true); } }}
                onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; setDraggingImage(true); } }}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDraggingImage(false); }}
                onDrop={dropImages}>
                <label className="upload-label">{t("ファイルを選択")}
                  <input type="file" accept={IMAGE_TYPES.join(",")} multiple onChange={addImages} disabled={working} />
                </label>
                <span className="image-hint">{t("Ctrl+Vで貼り付け / ここへドラッグ＆ドロップ")}</span>
              </div>
              {(editorAttachments.length > 0 || editorPreviewImage) && <>
                <small className="image-group-label">{t("保存済み")}</small>
                <div className="card-image-choice" role="group" aria-label={t("カードに表示する画像")}>
                  <span>{t("カードに表示する画像")}</span>
                  <label><input type="radio" name="card-image" value="auto" checked={(draft.card_image ?? "auto") === "auto"} disabled={working}
                    onChange={() => setDraft({ ...draft, card_image: "auto" })} />{t("自動")}</label>
                </div>
                <div className="editor-images">
                    {editorAttachments.map((attachment) => (
                      <div className="editor-image" key={attachment.id}>
                        {IMAGE_TYPES.includes(attachment.mime_type)
                          ? <button type="button" className="image-thumbnail" aria-label={t("{0}を拡大表示", { 0: attachment.filename })} onClick={() => setViewerImageId(attachment.id)}><img src={attachment.url} alt={attachment.filename} loading="lazy" /></button>
                          : <a href={attachment.url} download={attachment.filename}>{attachment.filename}</a>}
                        <button type="button" onClick={() => removeImage(attachment)} disabled={working} aria-label={t("{0}を削除", { 0: attachment.filename })}>{t("削除")}</button>
                        {IMAGE_TYPES.includes(attachment.mime_type) && <label className="card-image-radio">
                          <input type="radio" name="card-image" value={`attachment:${attachment.id}`} checked={draft.card_image === `attachment:${attachment.id}`} disabled={working}
                            aria-label={t("{0}をカードに表示", { 0: attachment.filename })} onChange={() => setDraft({ ...draft, card_image: `attachment:${attachment.id}` })} />{t("カード表示")}
                        </label>}
                      </div>
                    ))}
                    {editorPreviewImage && <div className="editor-image">
                      <button type="button" className="image-thumbnail" aria-label={t("サムネイルを拡大表示")} onClick={() => setViewerImageId("link-preview")}><img src={editorPreviewImage} alt={t("リンクサムネイル")} loading="lazy" referrerPolicy="no-referrer" /></button>
                      <small className="image-group-label">{t("サムネイル")}</small>
                      <label className="card-image-radio"><input type="radio" name="card-image" value="preview" checked={draft.card_image === "preview"} disabled={working}
                        aria-label={t("サムネイルをカードに表示")} onChange={() => setDraft({ ...draft, card_image: "preview" })} />{t("カード表示")}</label>
                    </div>}
                </div>
              </>}
              {pendingImages.length > 0 && <>
                <small className="image-group-label">{t("追加予定")}</small>
                <div className="editor-images">
                  {pendingImages.map((image) => <div className="editor-image" key={image.id}>
                    <img src={image.previewUrl} alt={image.file.name} />
                    <span className="pending-image-name" title={image.file.name}>{image.file.name}</span>
                    <button type="button" onClick={() => removePendingImage(image.id)} disabled={working} aria-label={t("{0}を取り消す", { 0: image.file.name })}>{t("取り消す")}</button>
                  </div>)}
                </div>
              </>}
            </section>
            <div className="editor-actions">
              {editingId && <button type="button" className="danger" onClick={remove} disabled={working}>{t("ゴミ箱へ")}</button>}
              <button type="submit" className="primary" disabled={working || !(editingId || draft.title.trim() || draft.body.trim() || draft.url.trim() || draft.checklist.length || pendingImages.length)}>{working ? t("保存中…") : t("保存")}</button>
            </div>
          </form>
        </div>
      )}
      {viewerImageId && viewerImages.length > 0 && <ImageViewer images={viewerImages} initialIndex={Math.max(0, viewerImages.findIndex((image) => image.id === viewerImageId))} onClose={() => setViewerImageId(null)} />}
    </main>
  );
}
