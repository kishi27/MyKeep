import { createContext, useContext } from "react";

export type Language = "ja" | "en";
export const LANGUAGE_SETTING = "mykeep.language";
export function savedLanguage(): Language {
  try { return localStorage.getItem(LANGUAGE_SETTING) === "en" ? "en" : "ja"; }
  catch { return "ja"; }
}

// Japanese keys also serve as the original text for messages kept in component state.
const english = {
  "通信に時間がかかっています。保存済みの場合もあるため、入力内容を残したまま再試行してください。": "The request timed out. It may already have been saved. Keep your input and try again.",
  "一覧が更新されました。もう一度読み込んでください。": "Notes changed while loading. Please refresh again.",
  "日付絞り込み": "Date filters", "名前変更": "Rename", "新しい条件名": "New search name",
  "条件の名前を変更しました。": "Search renamed.",
  "日付絞り込み・保存した条件": "Date filters and saved searches",
  "日付絞り込み中": "Date filter active", "対象の日付": "Date field", "開始日": "From date", "終了日": "Through date",
  "日付をクリア": "Clear dates", "開始日は終了日以前にしてください。": "The start date must be on or before the end date.",
  "端末のタイムゾーンで、終了日を含めて絞り込みます。": "Uses this device's time zone, including the entire end date.",
  "条件の名前": "Search name", "現在の条件を保存": "Save current search", "保存した条件": "Saved searches",
  "条件を選択": "Select a search", "呼び出す": "Load", "条件を削除": "Delete search",
  "条件を保存しました。": "Search saved.", "条件を適用しました。": "Search applied.", "保存した条件を削除しました。": "Saved search deleted.",
  "このブラウザに設定を保存できませんでした。": "Could not save settings in this browser.",
  "現在適用中の一覧・検索・ラベル・日付・並び順を、このブラウザに最大20件保存します。": "Save up to 20 combinations of view, search, label, applied dates and sort order in this browser.",
  "読む": "Read", "{0}を読む": "Read {0}", "メモを読む": "Read note", "編集する": "Edit",
  "完了": "Completed", "未完了": "Not completed",
  "この端末のバックアップ記録": "Backup record on this device",
  "ZIPファイルへの書き込み完了": "ZIP file write completed", "ZIP生成・ダウンロード開始": "ZIP generated; download started",
  "取得できなかった添付があります。完全なバックアップではありません。": "Some attachments could not be retrieved. This backup is incomplete.",
  "このブラウザには記録がありません。": "No record in this browser.",
  "ファイルが端末に残っているかは確認できません。ダウンロード一覧や保存先も確認してください。": "This does not confirm the file is still on your device. Check your downloads or save location.",
  "バックアップは完了しましたが、このブラウザに日時を保存できませんでした。": "Backup completed, but its date could not be saved in this browser.",
  "続きを再試行": "Retry loading more",
  "ログインの確認が必要です。入力内容を残したまま、別タブでMyKeepを開いてログインを確認してください。": "Please check your login. Keep your edits here and open MyKeep in another tab to sign in.",
  "通信できませんでした。接続を確認して再試行してください。ログイン切れの可能性もあるため、続く場合は別タブでMyKeepを開いて確認してください。": "Could not connect. Check your connection and retry. If this continues, open MyKeep in another tab to check whether your login has expired.",
  "サーバーで処理できませんでした。入力内容はそのままで、時間を置いて再試行してください。": "The server could not process the request. Keep your edits and try again later.",
  "応答の形式が正しくありません。入力内容を残したまま再試行してください。": "The response format was invalid. Keep your edits and retry.",
  "アクセスが拒否されました。別タブでMyKeepを開き、ログイン状態とアクセス権を確認してください。": "Access was denied. Open MyKeep in another tab to check your login and permissions.",
  "バックアップ件数の応答が正しくありません。ページを再読み込みしてください。": "Invalid backup counts. Please reload the page.",
  "バックアップ中にデータが変更されました。編集・追加・削除を止めて、もう一度実行してください。": "Data changed during the backup. Stop editing, adding or deleting data, then try again.",
  "ゴミ箱の完全削除が処理中です。完了後にバックアップをやり直してください。": "Trash is being permanently deleted. Try the backup again when it is complete.",
  "バージョン": "Version", "ビルド": "Build",
  "保存していない変更があります。保存せずに閉じますか？": "You have unsaved changes. Close without saving?",
  "別の画面でこのメモが更新されています。入力内容を控えてから、メモを開き直してください。": "This note was updated in another window or device. Copy your unsaved changes, then reopen the note.",
  "更新日時を確認してください。": "Please check the update timestamp.",
  "PINロック": "PIN Lock", "PINを設定": "Set PIN", "PINを変更": "Change PIN", "PINロックを解除": "Disable PIN Lock",
  "現在のPIN": "Current PIN", "新しいPIN": "New PIN", "PINを再入力": "Confirm PIN",
  "4桁のPINを入力してください": "Enter your 4-digit PIN", "PINが一致しません": "PINs do not match",
  "PINが正しくありません": "Incorrect PIN", "数字キーボード": "Numeric keyboard", "1桁削除": "Delete one digit",
  "PIN設定を更新しました。": "PIN settings updated.", "しばらく待ってから再試行してください。": "Please wait before trying again.",
  "{0}秒後に再試行できます。": "Try again in {0} seconds.", "PIN設定を読み書きできません。": "PIN settings could not be read or saved.",
  "スマホでMyKeepを開く際に4桁のPINで画面を保護します。": "Protect the MyKeep screen on your phone with a 4-digit PIN.",
  "PINを忘れた場合": "Forgot your PIN?",
  "現在のPINが分かる場合は、設定から変更・OFFにできます。メモや表示設定は消えません。": "If you know the current PIN, change or disable it in Settings. Your notes and display preferences stay intact.",
  "PINを忘れた場合、画面内から解除はできません。この端末に保存されたMyKeepの設定情報の初期化が必要です。表示設定やログイン状態も初期化される場合があります。": "If you forget the PIN, there is no in-app unlock. You must reset MyKeep’s settings stored on this device. This may also reset display preferences and sign you out.",
  "クラウドに保存されたメモ・画像・ラベルは削除されません。": "Notes, images and labels stored in the cloud will not be deleted.",
  "iPhone：Safari通常タブでは、設定 → アプリ → Safari → 詳細 → WebサイトデータでMyKeepのドメインを確認してください。ホーム画面アプリは別の保存領域を使うため、一覧にない場合やSafari側の削除ではPINが残る場合があります。アプリの削除・再追加による初期化は実機未確認です。": "iPhone: For a Safari tab, look for MyKeep’s domain in Settings → Apps → Safari → Advanced → Website Data. Home-screen apps use separate storage, so MyKeep may be missing from that list, or clearing Safari data may leave the PIN in place. Resetting by removing and re-adding the app has not been verified on a physical device.",
  "Android：ChromeでMyKeepを開き、アドレスバーのページ情報 → CookieとサイトデータからMyKeepの保存情報を削除できます。ホーム画面アプリにも反映されるかは端末・ブラウザによるため、再起動して確認してください。アプリのアンインストールだけで初期化できるとは限りません。": "Android: Open MyKeep in Chrome, then use Page info in the address bar → Cookies and site data to delete MyKeep’s stored data. Whether this also resets the home-screen app depends on your device and browser; reopen it to check. Uninstalling the app alone may not reset the PIN.",
  "MyKeepバックアップから復元": "Restore from MyKeep backup",
  "MyKeepバックアップZIPを選択": "Choose a MyKeep backup ZIP",
  "既存データは削除・上書きされません。": "Existing data will not be deleted or overwritten.",
  "復元対象：メモ {0}件／ラベル {1}件／親グループ {2}件／添付 {3}件": "In backup: {0} notes / {1} labels / {2} groups / {3} attachments",
  "ZIP内にない添付：{0}件。メモ本体は復元できます。": "Missing attachments: {0}. The notes can still be restored.",
  "追加復元を開始": "Start additive restore", "追加復元中…": "Restoring backup…",
  "追加復元が完了しました。": "Additive restore completed.",
  "代表画像は安全のため自動選択のままになる場合があります。復元後に編集画面で選び直せます。": "For safety, a card image may remain set to Auto. You can select it again in the note editor after restore.",
  "追加復元が終了しました。一部のデータは復元されていません。": "Restore finished. Some data was not restored.",
  "追加復元が中断しました。同じZIPから再試行できます。": "Restore was interrupted. You can retry with the same ZIP.",
  "新規追加 {0}件／既存のためスキップ {1}件／失敗 {2}件": "Added: {0} / Already exists: {1} / Failed: {2}",
  "ラベル追加 {0}件／親グループ追加 {1}件／既存利用 {2}件／失敗 {3}件": "Labels added: {0} / Groups added: {1} / Reused: {2} / Failed: {3}",
  "復元成功 {0}件／スキップ {1}件／失敗 {2}件": "Restored: {0} / Skipped: {1} / Failed: {2}",
  "添付欠損 {0}件／同一性を確認できず添付を保留 {1}件": "Missing from ZIP: {0} / Withheld because note identity could not be verified: {1}",
  "既存データを優先した競合 {0}件／ゴミ箱状態を解除 {1}件／代表画像の復元失敗 {2}件": "Conflicts preserving existing data: {0} / Removed from Trash: {1} / Card image restore failures: {2}",
  "同じZIPで再試行できます。既存IDのメモは増えず、同一性を確認できたメモの不足添付だけを追加します。": "You can retry the same ZIP. Existing note IDs are not duplicated; missing attachments are added only when the note identity is verified.",
  "外部プレビュー画像はURLのみ復元します。画像本体はZIPに含まれません。": "External preview images are restored as URLs only. Their image files are not included in the ZIP.",
  "バックアップZIPを読み取れませんでした。": "Could not read the backup ZIP.",
  "バックアップZIPは4GB以下にしてください。": "The backup ZIP must be 4 GB or smaller.",
  "バックアップZIPのファイル構成が不正です。": "The backup ZIP contains invalid file paths or entries.",
  "バックアップZIPのファイル数が上限を超えています。": "The backup ZIP exceeds the file count limit.",
  "バックアップの展開サイズが上限を超えています。": "The uncompressed backup exceeds the size limit.",
  "ZIP内にnotes.jsonがありません。": "The ZIP does not contain notes.json.",
  "MyKeepバックアップの形式・バージョン・データを確認してください。": "Check the MyKeep backup format, version and data.",
  "ラベルグループ": "Label groups", "新しいグループ名": "New group name", "グループを作成": "Create group",
  "グループ名を変更": "Rename group", "変更後のグループ名": "New group name", "グループを削除": "Delete group",
  "所属グループ": "Parent group", "グループなし": "No group", "{0}の所属グループ": "Parent group for {0}",
  "{0}のグループ名を変更": "Rename group {0}", "{0}のグループを削除": "Delete group {0}",
  "グループ「{0}」を削除しますか？": "Delete group “{0}”?",
  "所属ラベルとメモは削除されません。ラベルはグループなしに戻ります。": "Labels and notes will not be deleted. Labels will return to No group.",
  "グループ名は1〜100文字で入力してください。": "Enter a group name of 1–100 characters.",
  "グループを更新できませんでした。": "Could not update the group.",
  "移動先グループ": "Destination group", "選択したラベルを移動": "Move selected labels", "{0}件選択中": "{0} selected",
  "{0}件のラベルを移動しました。": "Moved {0} labels.", "ラベルを移動できませんでした。": "Could not move labels.",
  "移動するラベルを1〜50件指定してください。": "Select 1–50 labels to move.",
  "同じ名前のグループが既に存在します。": "A group with that name already exists.",
  "グループが見つかりません。": "Group not found.", "グループの指定が正しくありません。": "Invalid group.",
  "ラベル一覧の応答が正しくありません。": "Invalid label list response.",
  "画像ビューア": "Image viewer", "元画像を開く": "Open original image", "画像ビューアを閉じる": "Close image viewer",
  "閉じる": "Close", "前の画像": "Previous image", "次の画像": "Next image", "← 前": "← Previous", "次 →": "Next →",
  "📌 ピン留め": "📌 Pinned", "📦 アーカイブ": "📦 Archived", "📎 添付ファイル {0}件": "📎 Attachments: {0}",
  "ラベル名は1〜100文字で入力してください。": "Enter a label name of 1–100 characters.",
  "ラベルを作成できませんでした。": "Could not create the label.", "＋ 新規ラベルを作成": "+ Create new label",
  "新しいラベル名": "New label name", "追加": "Add", "メモが見つかりません。": "Note not found.",
  "読み込みに失敗しました。": "Could not load the data.", "ラベルは50件まで選択できます。": "You can select up to 50 labels.",
  "ラベル名を変更できませんでした。": "Could not rename the label.", "ラベルを削除できませんでした。": "Could not delete the labels.",
  "保存に失敗しました。": "Could not save the note.", "アーカイブから戻しました。": "Moved back from Archive.",
  "アーカイブしました。": "Archived.", "ピンを解除しました。": "Unpinned.", "更新に失敗しました。": "Could not update the note.",
  "ゴミ箱に移動しました。": "Moved to Trash.", "削除に失敗しました。": "Could not delete the note.",
  "取り消しに失敗しました。": "Could not undo the action.", "メモに戻しました。": "Moved back to Notes.",
  "復元しました。": "Restored.", "完全削除しました。": "Permanently deleted.", "ラベルを追加しました。": "Labels added.",
  "追加する既存ラベルを選び直してください。": "Select existing labels to add again.", "1メモのラベルは50件までです。": "A note can have up to 50 labels.",
  "処理に失敗しました。": "The operation failed.", "このメモをゴミ箱に移動しますか？": "Move this note to Trash?",
  "復元に失敗しました。": "Could not restore the note.",
  "このメモは完全削除の処理中のため復元できません。": "This note cannot be restored while permanent deletion is in progress.",
  "このメモは完全削除の処理中です。": "Permanent deletion of this note is in progress.",
  "このメモと添付画像を完全に削除しますか？元に戻せません。": "Permanently delete this note and its attachments? This cannot be undone.",
  "完全削除に失敗しました。": "Could not permanently delete the note.", "ゴミ箱を空にしました。": "Trash emptied.",
  "ゴミ箱を空にできませんでした。": "Could not empty Trash.", "この画像を削除しますか？": "Delete this image?",
  "画像の削除に失敗しました。": "Could not delete the image.", "ZIPを解析中…": "Reading ZIP…", "インポート中…": "Importing…",
  "インポート完了": "Import complete", "インポートに失敗しました。": "Import failed.", "エクスポート完了": "Export complete",
  "エクスポートに失敗しました。": "Export failed.", "サムネイル": "Thumbnail", "無題のメモ": "Untitled note",
  "まもなく完全削除": "Permanent deletion soon", "復元": "Restore", "完全削除": "Delete permanently", "ピン解除": "Unpin",
  "ピン留め": "Pin", "戻す": "Unarchive", "アーカイブ": "Archive", "ゴミ箱": "Trash", "メニューを開く": "Open menu",
  "メモへ戻る": "Go to Notes", "検索": "Search", "タイトル・本文・URL": "Title, body or URL", "検索をクリア": "Clear search",
  "並び順": "Sort", "更新日時（新しい順）": "Updated (newest first)", "更新日時（古い順）": "Updated (oldest first)",
  "作成日時（新しい順）": "Created (newest first)", "作成日時（古い順）": "Created (oldest first)", "作成": "Created",
  "作成日時": "Created", "更新日時": "Updated", "更新 {0}": "Updated {0}",
  "選択モードを終了": "Exit selection mode", "メモを選択": "Select notes", "選択を終了": "Exit selection", "選択": "Select",
  "更新": "Refresh", "設定メニュー": "Settings menu", "設定": "Settings", "新規メモ": "New note", "メニューを閉じる": "Close menu",
  "サイドバー": "Sidebar", "メモの表示": "Note views", "メモ": "Notes", "ピンあり": "Pinned", "ピンなし": "Unpinned",
  "ラベルなし": "Unlabeled", "画像なし": "Without images", "ラベル": "Labels", "ラベル整理": "Manage labels",
  "更新中…": "Refreshing…", "離して更新": "Release to refresh", "引っ張って更新": "Pull to refresh",
  "ゴミ箱内のメモは30日後に削除されます。": "Notes in Trash are permanently deleted after 30 days.", "ゴミ箱を空にする": "Empty Trash",
  "該当するメモはありません。": "No matching notes.", "メモはまだありません。": "No notes yet.", "ピンありのメモはありません。": "No pinned notes.",
  "ピンなしのメモはありません。": "No unpinned notes.", "ラベルなしのメモはありません。": "No unlabeled notes.",
  "画像なしのメモはありません。": "No notes without images.", "アーカイブはありません。": "Archive is empty.", "ゴミ箱は空です。": "Trash is empty.",
  "ゴミ箱一覧": "Trash notes", "ピン留めメモ": "Pinned notes", "メモ一覧": "Notes", "ピンなしメモ一覧": "Unpinned notes",
  "ラベルなしメモ一覧": "Unlabeled notes", "画像なしメモ一覧": "Notes without images", "アーカイブ一覧": "Archived notes",
  "読み込み中…": "Loading…", "一括操作": "Bulk actions", "全選択": "Select all", "全解除": "Deselect all", "終了": "Done",
  "このラベルを外す": "Remove this label", "メモに戻す": "Move to Notes", "他のラベルを付ける": "Add other labels", "処理中…": "Working…",
  "取り消す": "Undo", "一括ラベル追加": "Add labels to selected notes", "ラベルを追加": "Add labels",
  "登録済みラベルはありません。": "No saved labels.", "キャンセル": "Cancel", "適用": "Apply",
  "リッチリンクプレビュー": "Rich link previews", "タイトル表示": "Show titles", "本文表示": "Show body text", "ダークモード": "Dark mode",
  "自動更新間隔": "Auto-refresh interval", "言語": "Language", "インポート": "Import", "エクスポート": "Export",
  "これらのラベルはメモからも外れます。メモ本体は削除されません。": "These labels will also be removed from notes. The notes themselves will remain.",
  "ラベル名を変更": "Rename label", "変更後のラベル名": "New label name", "保存": "Save", "ラベルはありません。": "No labels.",
  "削除": "Delete", "選択したラベルを削除": "Delete selected labels", "Google Keep インポート": "Google Keep Import",
  "Takeout ZIPを選択": "Choose Takeout ZIP", "成功": "Succeeded", "ゴミ箱として取込": "Imported to Trash", "失敗": "Failed", "スキップ": "Skipped",
  "画像・添付": "Images / attachments", "メモ取得": "Fetching notes", "添付取得": "Fetching attachments", "添付成功": "Attachments saved",
  "添付失敗": "Attachments failed", "ZIP作成中...": "Creating ZIP…", "メモ取得中...": "Fetching notes…", "添付取得中...": "Fetching attachments…",
  "メモを編集": "Edit note", "タイトル": "Title", "本文": "Body", "チェックリスト": "Checklist", "＋ 項目を追加": "+ Add item", "項目": "Item",
  "ラベルを選択": "Select labels", "新しいラベル": "New label", "色": "Color", "メモの色": "Note color", "添付ファイル": "Attachments",
  "画像を追加": "Add images", "ファイルを選択": "Choose files", "Ctrl+Vで貼り付け / ここへドラッグ＆ドロップ": "Paste with Ctrl+V / drag and drop here",
  "保存済み": "Saved", "カードに表示する画像": "Image shown on card", "自動": "Auto", "カード表示": "Show on card",
  "サムネイルを拡大表示": "Enlarge thumbnail", "リンクサムネイル": "Link thumbnail", "サムネイルをカードに表示": "Show thumbnail on card",
  "追加予定": "Pending", "ゴミ箱へ": "Move to Trash", "保存中…": "Saving…",
  "「{0}」を作成しました。": "Created “{0}”.", "「{0}」は既に存在します。": "“{0}” already exists.",
  "{0} 更新ボタンで再試行してください。": "{0} Try again with Refresh.",
  "メモは保存しました。画像のアップロードに失敗: {0}。保存を押すと再試行できます。": "Note saved. Images failed to upload: {0}. Press Save to retry.",
  "選択した{0}件を完全に削除しますか？\nこの操作は元に戻せません。": "Permanently delete the {0} selected notes?\nThis cannot be undone.",
  "「{0}」を外しました。": "Removed “{0}”.", "成功 {0}件 / 失敗 {1}件{2}": "Succeeded: {0} / Failed: {1}{2}",
  "取り消し成功 {0}件 / 失敗 {1}件": "Undo succeeded: {0} / Failed: {1}",
  "ゴミ箱内の{0}件のメモを完全に削除しますか？\nこの操作は取り消せません。": "Permanently delete all {0} notes in Trash?\nThis cannot be undone.",
  "{0}件を完全削除しました。{1}件の削除に失敗しました。残ったメモは再試行できます。": "Deleted {0} notes permanently. {1} failed. You can retry the remaining notes.",
  "{0}: JPEG・PNG・WebP・GIF・AVIF のみ対応しています。": "{0}: Only JPEG, PNG, WebP, GIF and AVIF are supported.",
  "{0}: 1枚20MB以下にしてください。": "{0}: Each image must be 20 MB or smaller.",
  "完全削除まで あと{0}日": "{0} days until permanent deletion", "{0}件選択": "{0} selected", "{0}秒": "{0} seconds",
  "「{0}」を削除しますか？": "Delete “{0}”?", "選択した{0}件のラベルを削除しますか？": "Delete the {0} selected labels?",
  "{0}のラベル名を変更": "Rename label {0}", "{0}番目の項目をチェック": "Check item {0}", "{0}番目の項目": "Item {0}",
  "{0}番目の項目を削除": "Delete item {0}", "{0}を解除": "Remove {0}", "{0}を拡大表示": "Enlarge {0}", "{0}を削除": "Delete {0}",
  "{0}をカードに表示": "Show {0} on card", "{0}を取り消す": "Cancel {0}", "{0}を編集": "Edit {0}",
  "{0}を選択": "Select {0}", "{0}の選択を解除": "Deselect {0}", "{0}件: {1}": "{0} notes: {1}",
  "応答を読み取れませんでした。ページを再読み込みしてください。": "Could not read the response. Reload the page.",
  "一覧の指定が正しくありません。": "Invalid list filters.", "ラベル名を確認してください。": "Check the label name.",
  "ラベルが見つかりません。": "Label not found.", "ラベルの指定が正しくありません。": "Invalid labels.",
  "削除するラベルを1〜50件指定してください。": "Choose 1–50 labels to delete.", "変更先のラベルは既に存在します。": "That label name already exists.",
  "メモの内容を確認してください。": "Check the note contents.", "カード画像を確認してください。": "Check the card image.",
  "インポートするメモを確認してください。": "Check the note to import.", "ゴミ箱の指定が正しくありません。": "Invalid Trash option.",
  "日時を確認してください。": "Check the dates.", "ゴミ箱日時を確認してください。": "Check the Trash date.",
  "添付ファイルの形式を確認してください。": "Check the attachment format.", "ファイル名を確認してください。": "Check the filename.",
  "添付ファイルは20MB以下にしてください。": "Attachments must be 20 MB or smaller.", "添付ファイルが空です。": "The attachment is empty.",
  "画像が見つかりません。": "Image not found.", "見つかりません。": "Not found.", "この操作は許可されていません。": "This operation is not allowed.",
  "送信内容を確認してください。": "Check the submitted data.", "ZIP内にGoogle KeepのJSONが見つかりません。": "No Google Keep JSON files found in the ZIP.",
  "メモ一覧の応答が正しくありません。": "Invalid note list response.", "データ取得に失敗しました（HTTP {0}）。": "Could not fetch data (HTTP {0}).",
} as const;

export type MessageKey = keyof typeof english;
type Values = Record<string, string | number>;
const numberFormats = { ja: new Intl.NumberFormat("ja-JP"), en: new Intl.NumberFormat("en-US") };
export function formatMessage(key: MessageKey, values: Values = {}, language: Language = "ja"): string {
  let text: string = language === "en" ? english[key] : key;
  if (language === "en" && String(values[0]) === "1") {
    text = text.replace("{0} days", "{0} day").replace("{0} notes", "{0} note").replace("{0} selected notes", "{0} selected note");
  }
  return text.replace(/\{(\d+)\}/g, (_, name: string) => {
    const value = values[name];
    return typeof value === "number" ? numberFormats[language].format(value) : String(value ?? "");
  });
}

// Only use this for UI status/error strings, never for saved note data.
const patterns = (Object.keys(english) as MessageKey[]).filter((key) => key.includes("{0}")).map((key) => ({
  key,
  regex: new RegExp("^" + key.split(/\{\d+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([^\\n]*?)") + "$"),
}));
export function translateMessage(text: string, language: Language): string {
  if (language === "ja") return text;
  if (Object.hasOwn(english, text)) return english[text as MessageKey];
  for (const { key, regex } of patterns) {
    const match = regex.exec(text);
    if (match) return formatMessage(key, Object.fromEntries(match.slice(1).map((value, i) => {
      // Names and filenames are data. Only nested UI messages are translated again.
      const nested = (key === "{0} 更新ボタンで再試行してください。" && i === 0)
        || (key === "{0}件: {1}" && i === 1) || (key === "成功 {0}件 / 失敗 {1}件{2}" && i === 2);
      return [i, nested ? translateMessage(value, language) : value];
    })), language);
  }
  if (text.includes("\n")) return text.split("\n").map((line) => translateMessage(line, language)).join("\n");
  // Multiple attachment errors are joined with newlines; known API errors can also be nested in a bulk result.
  let translated = text;
  for (const key of Object.keys(english) as MessageKey[]) {
    if (!key.includes("{0}") && /[。…]$/.test(key)) translated = translated.split(key).join(english[key]);
  }
  return translated;
}

export const LanguageContext = createContext<{ language: Language; setLanguage: (language: Language) => void }>({ language: "ja", setLanguage: () => {} });
export function useI18n() {
  const { language, setLanguage } = useContext(LanguageContext);
  const locale = language === "en" ? "en-US" : "ja-JP";
  return { language, setLanguage, locale, t: (key: MessageKey, values?: Values) => formatMessage(key, values, language),
    uiMessage: (text: string) => translateMessage(text, language) };
}
