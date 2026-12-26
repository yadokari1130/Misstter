import { postToMisskey } from './PostAPI'
import { showNotification } from '../UI/Notification'
import { Scope } from '../UI/ScopeModal';
import { misskeyFlagAttribute, misskeyFlagClassName } from '../UI/ImageFlagButton';
import { misskeyButtonClassName } from '../UI/MisskeyPostButton';
import { getCW, getLocalOnly, getScope, getSensitive, getServer, getToken } from "./StorageReader"
import { Attachment } from '../../common/CommonType';
import browser from 'webextension-polyfill';

// 対象のコンポーザー要素を取得（指定がない場合はモーダルを優先し、なければ document 全体）
const getActiveComposerRoot = (composerRoot?: HTMLElement): ParentNode => {
  if (composerRoot) return composerRoot;
  const newModal = document.querySelector('[data-slot="xds-modal-body"]');
  if (newModal) return newModal;
  const oldDialog = document.querySelector('div[role="dialog"]');
  if (oldDialog) return oldDialog;
  return document;
};

const getQuoteRTUrl = async (composerRoot?: HTMLElement): Promise<string | null> => {
  const result = await browser.storage.local.get(['misskey_last_quote_url']);
  const url = result?.misskey_last_quote_url as string;
  if (!url) return null;

  const scope = getActiveComposerRoot(composerRoot);

  // 旧UI: data-testid="attachments" 内の @ユーザー名 を確認
  const oldAttachments = scope.querySelector('div[data-testid="attachments"]');
  if (oldAttachments) {
    const text = oldAttachments.textContent || "";
    if (/@\w+/.test(text)) return url;
    return null;
  }

  // 新UI: タイムライン上の引用ポストやリプライ元の誤検出を避けるため、コンポーザー(form / data-composer)内のみ確認する
  const newComposer = composerRoot
    ?? document.querySelector<HTMLElement>('[data-slot="xds-modal-body"]')
    ?? document.querySelector<HTMLElement>('[data-composer]');
  if (newComposer) {
    const newQuote = newComposer.matches('form, [data-composer]')
      ? newComposer.querySelector('div.pointer-events-none article, [data-slot="embedded-tweet-frame"] article')
      : newComposer.querySelector('form div.pointer-events-none article, form [data-slot="embedded-tweet-frame"] article, [data-composer] div.pointer-events-none article, [data-composer] [data-slot="embedded-tweet-frame"] article');
    if (newQuote) {
      const text = newQuote.textContent || "";
      if (/@\w+/.test(text)) return url;
    }
  }
  return null;
}

let latestTweetId: string | null = null;
let latestNoteId: string | null = null;
let syncTimeout: ReturnType<typeof setTimeout> | null = null;
let lastOptions: any = null;

const trySyncIds = () => {
    browser.storage.sync.get(['misskey_self_reply']).then((result) => {
        if (!result?.misskey_self_reply) return;
        
        if (latestTweetId && latestNoteId) {
            if (syncTimeout) clearTimeout(syncTimeout);
            
            syncTimeout = setTimeout(() => {
                const tweetId = latestTweetId;
                const noteId = latestNoteId;
                latestTweetId = null;
                latestNoteId = null;
                
                if (tweetId && noteId && lastOptions) {
                    browser.runtime.sendMessage({
                        type: 'saveLinkPair',
                        twitterId: tweetId,
                        misskeyId: noteId,
                        options: lastOptions
                    }).catch(e => console.error('[Misstter] Failed to send saveLinkPair message', e));
                }
            }, 2000);
        }
    });
};

window.addEventListener('message', (event) => {
    if (event.data?.type === 'MISSTTER_TWEET_CREATED' && event.data?.tweetId) {
        latestTweetId = event.data.tweetId;
        trySyncIds();
    }
});

export const setLatestNoteId = (noteId: string, options: any) => {
    latestNoteId = noteId;
    lastOptions = options;
    trySyncIds();
};

const injectFetchPatch = () => {
    if ((window as any).__misstter_fetch_patch_injected) return;
    (window as any).__misstter_fetch_patch_injected = true;
    
    const script = document.createElement('script');
    script.src = browser.runtime.getURL('js/misskey_fetch_patch.js');
    script.async = false;
    (document.head || document.documentElement).prepend(script);
};

injectFetchPatch();


const truncateText = (text: string, maxLength: number) => {
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return chars.slice(0, maxLength - 3).join('') + '...';
};

// 新UIのオーバーレイ div[aria-hidden="true"] から改行を保持してテキストを抽出する
const getOverlayText = (textarea: HTMLTextAreaElement): string => {
  const overlay = textarea.parentElement?.querySelector('div[aria-hidden="true"]');
  if (!overlay) return "";
  if (overlay.children.length > 0) {
    return Array.from(overlay.children)
      .map((line) => line.textContent ?? "")
      .join('\n');
  }
  return overlay.textContent ?? "";
};

const getTweetText = (composerRoot?: HTMLElement) => {
  const scope = getActiveComposerRoot(composerRoot);

  // 旧UI: tweetTextarea_0..19 を走査
  let text = "";
  for (let i = 0; i < 20; i++) {
    let textContents = scope.querySelectorAll(`div[data-testid="tweetTextarea_${i}"] div[data-block="true"], textarea[data-testid="tweetTextarea_${i}"]`);
    if (textContents.length === 0 && !composerRoot) {
      textContents = document.querySelectorAll(`div[role="dialog"] div[data-testid="tweetTextarea_${i}"] div[data-block="true"], div[role="dialog"] textarea[data-testid="tweetTextarea_${i}"]`);
    }
    if (textContents.length === 0 && !composerRoot) {
      textContents = document.querySelectorAll(`div[data-testid="tweetTextarea_${i}"] div[data-block="true"], textarea[data-testid="tweetTextarea_${i}"]`);
    }

    if (!textContents || textContents.length === 0) continue;
    text += Array.from(textContents).map((textContent) => {
      return textContent instanceof HTMLTextAreaElement ? textContent.value : textContent.textContent;
    }).join('\n') + '\n\n';
  }
  if (text) return text;

  // 新UI: textarea[aria-multiline="true"] の value を結合（非アクティブなツリー行で value が空の場合はオーバーレイ div を参照）
  const newTextareas = scope.querySelectorAll('textarea[aria-multiline="true"]');
  if (newTextareas.length > 0) {
    return Array.from(newTextareas)
      .map((el) => {
        const textarea = el as HTMLTextAreaElement;
        return textarea.value.length > 0 ? textarea.value : getOverlayText(textarea);
      })
      .filter((value) => value.length > 0)
      .join('\n\n');
  }

  return "";
}

const getTweetVideos = async (composerRoot?: HTMLElement) => {
  const scope = getActiveComposerRoot(composerRoot);
  const oldVideos = scope.querySelectorAll("div[data-testid='attachments'] video > source");
  const newVideos = scope.querySelectorAll("li[data-media-tile] video > source, li[data-media-tile] video[src]");
  const videos = oldVideos.length > 0 ? oldVideos : newVideos;

  const seenUrls = new Set<string>();
  const res: Attachment[] = []

  for (const video of Array.from(videos)) {
    const mediaTile = video.closest('li[data-media-tile]');
    const videoRoot = mediaTile ?? video.parentElement?.parentElement;
    const flagButton = videoRoot?.querySelector(`.${misskeyFlagClassName}`);
    const isFlagged = flagButton?.getAttribute(misskeyFlagAttribute) === "true";
    const url = video.getAttribute('src');
    if (!url || !url.startsWith("blob:") || seenUrls.has(url)) continue;
    seenUrls.add(url);
    const blob = await fetch(url).then(res => res.blob());
    res.push({ blob: blob, isSensitive: isFlagged });
  }

  return res;
}

const getTweetImages = async (composerRoot?: HTMLElement): Promise<Attachment[]> => {
  const scope = getActiveComposerRoot(composerRoot);
  const oldImages = scope.querySelectorAll("div[data-testid='attachments'] img");
  const newImages = scope.querySelectorAll("li[data-media-tile] img");
  const images = oldImages.length > 0 ? oldImages : newImages;

  const res: Attachment[] = []

  for (const image of Array.from(images)) {
    const mediaTile = image.closest('li[data-media-tile]');
    const imageRoot = mediaTile ?? image.parentElement?.parentElement?.parentElement?.parentElement;
    const flagButton = imageRoot?.querySelector(`.${misskeyFlagClassName}`);
    const isFlagged = flagButton?.getAttribute(misskeyFlagAttribute) === "true";
    const url = image.getAttribute('src');
    if (!url || !url.startsWith("blob:")) continue;
    const blob = await (await fetch(url)).blob();
    res.push({ blob: blob, isSensitive: isFlagged });
  }

  return res;
}

const getReplyMisskeyId = (composerRoot?: HTMLElement): string | undefined => {
  if (composerRoot) {
    const scopedButton = composerRoot.querySelector(`.${misskeyButtonClassName}[data-reply-misskey-id]`);
    if (scopedButton) return scopedButton.getAttribute('data-reply-misskey-id') || undefined;
  }

  const dialogButton = document.querySelector(`div[role="dialog"] .${misskeyButtonClassName}[data-reply-misskey-id], [data-slot="xds-modal-body"] .${misskeyButtonClassName}[data-reply-misskey-id]`);
  if (dialogButton) return dialogButton.getAttribute('data-reply-misskey-id') || undefined;

  const anyButton = document.querySelector(`.${misskeyButtonClassName}[data-reply-misskey-id]`);
  return anyButton?.getAttribute('data-reply-misskey-id') || undefined;
}

export const tweetToMisskey = async (composerRoot?: HTMLElement) => {
  try {
    let text = truncateText(getTweetText(composerRoot) ?? "", 3000);
    const images = await getTweetImages(composerRoot);
    const videos = await getTweetVideos(composerRoot);
    const replyId = getReplyMisskeyId(composerRoot);
    
    const quoteUrl = await getQuoteRTUrl(composerRoot);
    if (quoteUrl) text = text ? `${text}\n${quoteUrl}` : quoteUrl;
  
    if (!text && images.length == 0 && videos.length == 0) {
      showNotification('Misskeyへの投稿内容がありません', 'error')
      return;
    }
  
    const [token, server, cw, sensitive, scope, localOnly] = await Promise.all([
      getToken(), getServer(), getCW(), getSensitive(), getScope(), getLocalOnly(),
    ])
  
    const options = { cw, token, server, sensitive, scope: scope as Scope, localOnly, replyId }
    const noteId = await postToMisskey(text, images, videos, options);
    if (noteId) {
      setLatestNoteId(noteId, options);
    }
  } catch (e) {
    console.error(e)
    showNotification('Misskeyへの投稿に失敗しました', 'error')
  }
}
