import browser from 'webextension-polyfill';
import { tweetToMisskey } from '../System/TwitterCrawler';
import { REPLY_BUTTON_LABELS } from '../../common/constants';
import { createScopeButton, scopeButtonClassName } from "../UI/ScopeButton"
import { createMisskeyPostButton, misskeyButtonClassName, syncDisableState } from "../UI/MisskeyPostButton"
import { createMisskeyImageOptionButton } from "../UI/ImageFlagButton"
import { getCW, getLocalOnly, getScope, getSelfReply, getSensitive, getServer, getToken } from "../System/StorageReader"
import { createLocalOnlyButton, localOnlyButtonClassName } from "../UI/LocalOnlyButton";
import {createRenoteButton, renoteButtonClassName} from "../UI/RenoteButton";
import { createEmojiPickerButton, emojiPickerButtonClassName } from "../UI/EmojiPickerButton";
import { fetchEmojis } from '../UI/EmojiPickerModal';

// 旧UI用セレクター
const gifButtonSelector = 'button[data-testid="gifSearchButton"]'
const oldButtonSelector = 'button[data-testid="tweetButton"], button[data-testid="tweetButtonInline"]'
const editButtonSelector = 'button[role="button"]'
const postButtonSelector = 'div[data-testid="FloatingActionButtonBase"]'

// 新UI（XDS）用セレクター
const newPrimaryButtonSelector = 'button[data-slot="xds-button"].bg-btn-primary'
const newToolbarMarkerSelector = '[data-truncated-list], svg[data-icon="icon-gif"], svg[data-icon="icon-photo"]'

// 旧UI・新UI共通セレクター
const attachmentsImageSelector = 'div[data-testid="attachments"] div[role="group"], li[data-media-tile]'
const bookmarkButtonSelector = 'button[data-testid="bookmark"], button[data-testid="removeBookmark"], [data-engagement-action="bookmark"] button'
const retweetButtonSelector = 'button[data-testid="retweet"], [data-engagement-action="retweet"] button'
const tweetSelector = 'article[data-testid="tweet"], div[role="article"][data-href*="/status/"], article'
const replyButtonSelector = 'button[data-testid="reply"], [data-engagement-action="reply"] button'
const tweetTextSelector = 'div[data-testid="tweetText"], div[role="article"][data-href*="/status/"] span[id$="-text"], article div.whitespace-pre-wrap.letterforms-chirp[dir="auto"], div[data-slot="embedded-tweet-frame"] div.whitespace-pre-wrap[dir="auto"]'

const isNewUIButton = (el: HTMLElement) => el.getAttribute('data-slot') === 'xds-button';

// ツイートボタンが属するコンポーザーのルート要素を取得する
const getComposerRoot = (tweetButton: HTMLElement): HTMLElement | undefined => {
  if (isNewUIButton(tweetButton)) {
    // closest() に複数セレクタを渡すとDOM上で最も近い要素(form等)が返るため、モーダル全体を優先して個別に探索する
    return (
      (tweetButton.closest('[data-slot="xds-modal-body"]') as HTMLElement | null) ??
      (tweetButton.closest('[data-composer]') as HTMLElement | null) ??
      (tweetButton.closest('form') as HTMLElement | null) ??
      undefined
    );
  }
  return (tweetButton.closest('div[role="dialog"]') as HTMLElement | null) ?? undefined;
};

// 新UIコンポーザーのツールバー行（アイコン群とポストボタンを含む行）を取得する
const getNewComposerToolbarRow = (tweetButton: HTMLElement): HTMLElement | null => {
  let current: HTMLElement | null = tweetButton.parentElement;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (current.querySelector(newToolbarMarkerSelector)) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
};

// 新UIのプライマリボタンがコンポーザーの投稿ボタンかどうかを判定する
const isNewComposerPostButton = (button: HTMLElement): boolean => {
  if (!button.closest('[data-composer], [data-slot="xds-modal-footer"]')) return false;
  if (!getNewComposerToolbarRow(button)) return false;
  const composerRoot = getComposerRoot(button);
  if (!composerRoot) return false;
  return composerRoot.querySelector('textarea[aria-multiline="true"]') !== null;
};

// コンポーザー下部のツールバーアイコン配置先を取得する
const getComposerIconsBlock = (tweetButton: HTMLElement, composerRoot?: HTMLElement): HTMLElement | null => {
  if (isNewUIButton(tweetButton)) {
    const toolbarRow = getNewComposerToolbarRow(tweetButton);
    if (!toolbarRow) return null;
    const truncatedList = toolbarRow.querySelector('[data-truncated-list]');
    // [data-truncated-list] の親 (col-start-1 row-start-1) のさらに親 (grid) に2行目として追加する
    const firstRow = truncatedList?.parentElement;
    if (firstRow?.parentElement?.classList.contains('grid')) {
      return firstRow.parentElement;
    }
    if (firstRow) return firstRow;

    // リプ欄のインラインコンポーザー: 横スクロールコンテナ(.scrollbar-hide)の外側(ツールバーラッパー)に2行目として追加する
    const icon = toolbarRow.querySelector('svg[data-icon="icon-gif"], svg[data-icon="icon-photo"]');
    const scrollContainer = icon?.closest('div.scrollbar-hide');
    if (scrollContainer) {
      const toolbarFlexRow = scrollContainer.closest('div.justify-between');
      if (toolbarFlexRow?.parentElement) return toolbarFlexRow.parentElement;
    }

    const iconRow = icon?.closest('div.items-center.gap-1') as HTMLElement | null;
    if (iconRow?.parentElement?.classList.contains('grid')) {
      return iconRow.parentElement;
    }
    return iconRow;
  }

  const searchRoot: ParentNode = composerRoot ?? document;
  const gifButton = searchRoot.querySelector(gifButtonSelector) ?? document.querySelector(gifButtonSelector);
  return (gifButton?.parentElement?.parentElement?.parentElement?.parentElement?.parentElement?.parentElement as HTMLElement | null) ?? null;
};


//リノートボタンを作成する
const addRenoteButton = (iconBox: HTMLElement, url: string) => {
  // すでにボタンがある場合は何もしない
  if (iconBox.querySelector(`.${renoteButtonClassName}`)) return;
  const renoteButton = createRenoteButton(url);
  iconBox.appendChild(renoteButton);
}

// スコープボタンを作成する
const addScopeButton = (iconBox: HTMLElement) => {
  // すでにボタンがある場合は何もしない
  if (iconBox.querySelector(`.${scopeButtonClassName}`)) return;
  const scopeButton = createScopeButton();
  iconBox.appendChild(scopeButton);
}

// 連合なしボタンを作成する
const addLocalOnlyButton = (iconBox: HTMLElement) => {
  if (iconBox.querySelector(`.${localOnlyButtonClassName}`)) return;
  const localOnlyButton = createLocalOnlyButton();
  iconBox.appendChild(localOnlyButton);
}

// 絵文字ピッカーボタンを作成する
const addEmojiPickerButton = (iconBox: HTMLElement) => {
  if (iconBox.querySelector(`.${emojiPickerButtonClassName}`)) return;
  const emojiPickerButton = createEmojiPickerButton();
  iconBox.appendChild(emojiPickerButton);
}

// ミスキーへの投稿ボタンを追加する
const addMisskeyPostButton = (tweetButton: HTMLElement, tweetBox: HTMLElement, composerRoot?: HTMLElement, replyMisskeyId?: string) => {
  // すでにボタンがある場合は何もしない
  if (tweetBox.querySelector(`.${misskeyButtonClassName}`)) return;

  const misskeybutton = createMisskeyPostButton(() => tweetToMisskey(composerRoot), tweetButton);
  misskeybutton.style.flexShrink = '0';
  if (isNewUIButton(tweetButton)) {
    // 新UIの上部欄・モーダルは gap-3 が設定されているため横余白を詰め、リプ欄のように gap がない場合は左余白を付ける
    misskeybutton.style.marginLeft = tweetBox.classList.contains('gap-3') ? '0' : '8px';
    misskeybutton.style.marginRight = '0';
    tweetBox.style.alignItems = 'center';
  }
  if (replyMisskeyId) {
    misskeybutton.setAttribute('data-reply-misskey-id', replyMisskeyId);
  }
  
  tweetBox.appendChild(misskeybutton);
  syncDisableState(tweetButton, misskeybutton);
}

// ミスキーへのセンシティブ設定ボタンを追加する
const addMisskeyImageOptionButton = (editButton: HTMLElement, attachmentsImage: HTMLElement) => {
  const misskeybutton = createMisskeyImageOptionButton();
  if (attachmentsImage.matches('li[data-media-tile]')) {
    // 新UIのメディア編集ボタン行は gap-1 が設定されているため横余白を詰める
    misskeybutton.style.marginLeft = '0';
    misskeybutton.style.marginRight = '0';
  }
  editButton.parentElement!.insertBefore(misskeybutton, editButton);
}

const extractTweetId = (url: string) => {
  const match = url.match(/(?:https?:\/\/(?:x|twitter)\.com)?\/[^\/]+\/status\/(\d+)/);
  if (match) return match[1];
  return null;
}

const getReplyTweetId = (composerRoot?: HTMLElement): string | null => {
  // 新UIの詳細ページではインライン返信欄が親ツイートの <article> 内にあるため、SPA遷移直後のURL更新漏れを防ぐ
  const parentArticle = composerRoot?.closest('article') as HTMLElement | null;
  if (parentArticle) {
    const parentUrl = getTweetUrl(parentArticle);
    if (parentUrl) {
      const parentId = extractTweetId(parentUrl);
      if (parentId) return parentId;
    }
  }

  const locationId = extractTweetId(window.location.href)
  if (locationId) return locationId;
  
  const dialog = composerRoot?.closest('div[role="dialog"], [data-slot="xds-modal-body"]')
    ?? document.querySelector('div[role="dialog"], [data-slot="xds-modal-body"]');
  if (dialog) {
    const timeLink = dialog.querySelector('time')?.parentElement as HTMLAnchorElement | null;
    if (timeLink && timeLink.href) {
      const modalId = extractTweetId(timeLink.href);
      if (modalId) return modalId;
    }

    // 新UIは <time> を使わず data-href や /status/ リンクを直接持つ
    const dataHrefEl = dialog.querySelector('[data-href*="/status/"]');
    const dataHref = dataHrefEl?.getAttribute('data-href');
    if (dataHref) {
      const modalId = extractTweetId(dataHref);
      if (modalId) return modalId;
    }

    const statusLink = dialog.querySelector('a[href*="/status/"]') as HTMLAnchorElement | null;
    if (statusLink && statusLink.href) {
      const modalId = extractTweetId(statusLink.href);
      if (modalId) return modalId;
    }
  }
  
  return null;
}

const foundTweetButtonHandler = async (tweetButton: HTMLElement) => {
  if (!tweetButton) return;
  if (tweetButton.getAttribute('data-misskey-button-handled') === 'true') return;
  tweetButton.setAttribute('data-misskey-button-handled', 'true');

  const composerRoot = getComposerRoot(tweetButton);
  const buttonText = tweetButton.innerText.trim();
  const selfReplyEnabled = await getSelfReply();

  let replyTweetId: string | null = null;
  
  const isReplyButton = REPLY_BUTTON_LABELS.indexOf(buttonText) !== -1;
  if (isReplyButton) {
    replyTweetId = getReplyTweetId(composerRoot);
  }
  if (!replyTweetId) {
    const result = await browser.storage.local.get("misskey_last_reply_url");
    const replyUrl = result?.misskey_last_reply_url as string;
    if (replyUrl) replyTweetId = extractTweetId(replyUrl);
    await browser.storage.local.remove("misskey_last_reply_url");
  }

  if (!selfReplyEnabled) {
    // セルフリプライ設定がオフの場合はバックエンドAPIへ問い合わせず、リプライ時はボタンを非表示にする
    if (isReplyButton || replyTweetId) return;
  }

  let replyMisskeyId: string | undefined = undefined;
  if (selfReplyEnabled && replyTweetId) {
    try {
      const [token, server] = await Promise.all([getToken(), getServer()]);
      const misskeyId = await browser.runtime.sendMessage({
        type: 'getLinkPair',
        twitterId: replyTweetId,
        options: { token, server }
      });
      
      if (misskeyId) replyMisskeyId = misskeyId;
      else {
        console.warn(`[Misstter] 返信先ポスト(${replyTweetId})に対応するMisskeyのノートIDが見つからないためボタンを非表示にしました`);
        return;
      }
    } catch (e) {
      console.error('[Misstter] Failed to check reply link', e);
      return;
    }
  }
  
  if (selfReplyEnabled && isReplyButton && !replyMisskeyId) {
    // URL更新や親ポスト描画より先に発火した可能性があるため再試行を許可する
    tweetButton.removeAttribute('data-misskey-button-handled');
    console.warn('[Misstter] 返信先ポストのIDを取得できなかったため後で再試行します');
    return;
  }

  // add misskey post button
  const tweetBox = tweetButton.parentElement as HTMLElement;
  if (tweetBox) { addMisskeyPostButton(tweetButton, tweetBox, composerRoot, replyMisskeyId); }

  // add scope button and local only button
  const iconsBlock = getComposerIconsBlock(tweetButton, composerRoot);
  if (iconsBlock) {
    if (isNewUIButton(tweetButton)) {
      // 新UIでは既存のツールバー行・横スクロール領域に干渉しないよう専用コンテナを2行目として配置する
      let extensionRow = iconsBlock.querySelector('.misskey-extension-row') as HTMLElement | null;
      if (!extensionRow) {
        extensionRow = document.createElement('div');
        extensionRow.className = 'misskey-extension-row';
        if (iconsBlock.classList.contains('grid')) {
          extensionRow.style.gridColumn = '1';
        }
        extensionRow.style.display = 'flex';
        extensionRow.style.alignItems = 'center';
        extensionRow.style.flexWrap = 'wrap';
        iconsBlock.appendChild(extensionRow);
      }

      addScopeButton(extensionRow);
      addLocalOnlyButton(extensionRow);
      addEmojiPickerButton(extensionRow);
    } else {
      if (!iconsBlock.querySelector('.misskey-extension-break')) {
        iconsBlock.style.flexWrap = 'wrap';
        const breakEl = document.createElement('div');
        breakEl.className = 'misskey-extension-break';
        breakEl.style.flexBasis = '100%';
        breakEl.style.height = '0px';
        breakEl.style.margin = '0';
        breakEl.style.padding = '0';
        iconsBlock.appendChild(breakEl);
      }
      
      addScopeButton(iconsBlock);
      addLocalOnlyButton(iconsBlock);
      addEmojiPickerButton(iconsBlock);
    }
  }
}

const findMediaEditButton = (attachmentsImage: HTMLElement): HTMLElement | null => {
  if (attachmentsImage.matches('li[data-media-tile]')) {
    const startTopButton = attachmentsImage.querySelector('div.start-2.top-2 button[data-slot="xds-button"]') as HTMLElement | null;
    if (startTopButton) return startTopButton;

    // フォールバック: 削除ボタンやpointer-events-none内(やり直しボタン等)を除外して取得
    const candidates = attachmentsImage.querySelectorAll('button[data-slot="xds-button"]:not([data-remove-media])');
    for (const candidate of Array.from(candidates)) {
      if (!candidate.closest('.pointer-events-none')) {
        return candidate as HTMLElement;
      }
    }
    return null;
  }

  return attachmentsImage.querySelector(editButtonSelector) as HTMLElement | null;
}

const foundAttachmentsImageHandler = (attachmentsImage: HTMLElement) => {
  // すでにボタンがある場合は何もしない
  if (attachmentsImage.getAttribute('data-has-flag-button')) return;

  const editButton = findMediaEditButton(attachmentsImage);
  if (!editButton) return;
  attachmentsImage.setAttribute('data-has-flag-button', 'true');
  addMisskeyImageOptionButton(editButton, attachmentsImage);
}

const getTweetUrl = (tweet: HTMLElement) => {
  // 新UI: ルート要素（または直近の祖先）の data-href に投稿URLが入っている
  const dataHref = tweet.getAttribute('data-href')
    ?? tweet.closest('[data-href*="/status/"]')?.getAttribute('data-href');
  if (dataHref) {
    const match = dataHref.match(/([^\/]+)\/status\/(\d+)/);
    if (match) return `https://x.com/${match[1]}/status/${match[2]}`;
  }

  // 旧UI・詳細ページ親ツイート: 引用ツイート内を除外して a[href*="/status/"] から抽出
  const links = Array.from(tweet.querySelectorAll('a[href*="/status/"]')) as HTMLAnchorElement[];
  const ownLink = links.find((link) => !link.closest('[data-slot="embedded-tweet-frame"]')) ?? links[0];
  if (ownLink) {
    const match = ownLink.href.match(/([^\/]+)\/status\/(\d+)/);
    if (match) return `https://x.com/${match[1]}/status/${match[2]}`;
  }

  return null;
}

const getBookmarkIconsBlock = (tweet: HTMLElement, bookmarkButton: Element): HTMLElement | null => {
  const bookmarkAction = tweet.querySelector('[data-engagement-action="bookmark"]');
  if (bookmarkAction) {
    const wrapper = bookmarkAction.parentElement;
    // 新UIでは @max-[290px]:hidden や無名ラッパーの親 (flex shrink-0 items-center) がボタン行
    return (wrapper && !wrapper.classList.contains('flex') && wrapper.parentElement)
      ? wrapper.parentElement
      : wrapper;
  }
  return (bookmarkButton.parentElement?.parentElement as HTMLElement | null) ?? null;
}

const foundTweetHandler = (tweet: HTMLElement) => {
  // タイムライン上の div[role="article"][data-href] 内側にある article は外側で処理するためスキップ
  if (tweet.tagName === 'ARTICLE' && !tweet.matches('article[data-testid="tweet"]') && tweet.closest('div[role="article"][data-href*="/status/"]')) {
    return;
  }
  if (tweet.getElementsByClassName(renoteButtonClassName).length > 0) return

  const bookmarkButton = tweet.querySelector(bookmarkButtonSelector);
  if (!bookmarkButton) return;

  const iconsBlock = getBookmarkIconsBlock(tweet, bookmarkButton);
  const tweetUrl = getTweetUrl(tweet);
  if (iconsBlock && tweetUrl) addRenoteButton(iconsBlock, tweetUrl);

  const retweetButton = tweet.querySelector(retweetButtonSelector);
  if (retweetButton && !retweetButton.hasAttribute('data-misskey-rt-hooked')) {
    retweetButton.setAttribute('data-misskey-rt-hooked', 'true');
    retweetButton.addEventListener('click', () => {
      if (tweetUrl) browser.storage.local.set({ misskey_last_quote_url: tweetUrl });
    });
  }

  const replyButton = tweet.querySelector(replyButtonSelector);
  if (replyButton && !replyButton.hasAttribute('data-misskey-reply-hooked')) {
    replyButton.setAttribute('data-misskey-reply-hooked', 'true');
    replyButton.addEventListener('click', () => {
      if (tweetUrl) browser.storage.local.set({ misskey_last_reply_url: tweetUrl });
    });
  }
}

const foundPostButtonHandler = (postButton: HTMLElement) => {
  if (postButton.hasAttribute('data-misskey-reply-hooked')) return;
  
  const match = window.location.href.match(/\/status\/(\d+)/);
  if (!match) return;
  const replyTweetUrl = window.location.href;
  
  postButton.setAttribute('data-misskey-reply-hooked', 'true');
  postButton.addEventListener('click', () => {
    browser.storage.local.set({ misskey_last_reply_url: replyTweetUrl });
  });
}

let zoomedEmojiContainer: HTMLDivElement | null = null;

const createZoomedEmojiContainer = () => {
  if (zoomedEmojiContainer) return;
  zoomedEmojiContainer = document.createElement('div');
  zoomedEmojiContainer.style.position = 'fixed';
  zoomedEmojiContainer.style.zIndex = '999999';
  zoomedEmojiContainer.style.pointerEvents = 'none';
  zoomedEmojiContainer.style.visibility = 'hidden';
  zoomedEmojiContainer.style.opacity = '0';
  zoomedEmojiContainer.style.transform = 'scale(0.8)';
  zoomedEmojiContainer.style.transition = 'opacity 0.1s ease-out, transform 0.1s ease-out';
  zoomedEmojiContainer.style.backgroundColor = 'rgba(0, 0, 0, 0.7)';
  zoomedEmojiContainer.style.borderRadius = '8px';
  zoomedEmojiContainer.style.padding = '8px';
  zoomedEmojiContainer.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
  
  const img = document.createElement('img');
  img.style.display = 'block';
  img.style.width = 'auto';
  img.style.height = '5em';
  img.style.maxWidth = 'min(240px, 90vw)';
  img.style.maxHeight = 'min(120px, 90vh)';
  img.style.objectFit = 'contain';
  zoomedEmojiContainer.appendChild(img);
  
  document.body.appendChild(zoomedEmojiContainer);
}

const showZoomedEmoji = (imgEl: HTMLImageElement) => {
  if (!zoomedEmojiContainer) createZoomedEmojiContainer();
  if (!zoomedEmojiContainer) return;
  
  const img = zoomedEmojiContainer.querySelector('img');
  if (img) img.src = imgEl.src;
  
  zoomedEmojiContainer.style.visibility = 'hidden';
  zoomedEmojiContainer.style.display = 'block';
  
  const rect = imgEl.getBoundingClientRect();
  
  requestAnimationFrame(() => {
    if (!zoomedEmojiContainer) return;
    const zoomWidth = zoomedEmojiContainer.offsetWidth;
    const zoomHeight = zoomedEmojiContainer.offsetHeight;
    
    let left = rect.right + 10;
    let top = rect.top + (rect.height / 2) - (zoomHeight / 2);
    
    if (left + zoomWidth > window.innerWidth) {
      left = rect.left - zoomWidth - 10;
    }
    
    if (top < 10) top = 10;
    if (top + zoomHeight + 10 > window.innerHeight) top = window.innerHeight - zoomHeight - 10;
    
    zoomedEmojiContainer.style.left = `${left}px`;
    zoomedEmojiContainer.style.top = `${top}px`;
    
    zoomedEmojiContainer.style.visibility = 'visible';
    zoomedEmojiContainer.style.opacity = '1';
    zoomedEmojiContainer.style.transform = 'scale(1)';
  });
}

const hideZoomedEmoji = () => {
  if (zoomedEmojiContainer) {
    zoomedEmojiContainer.style.opacity = '0';
    zoomedEmojiContainer.style.transform = 'scale(0.8)';
    setTimeout(() => {
      if (zoomedEmojiContainer && zoomedEmojiContainer.style.opacity === '0') {
        zoomedEmojiContainer.style.visibility = 'hidden';
      }
    }, 100);
  }
}

const foundTweetTextHandler = async (tweetText: HTMLElement) => {
  // コンポーザーの入力オーバーレイ等を誤って置換しないよう除外する
  if (tweetText.closest('[aria-hidden="true"], [data-composer], form')) return;
  if (tweetText.getAttribute('data-misskey-emoji-processed') === 'true') return;
  tweetText.setAttribute('data-misskey-emoji-processed', 'true');

  const emojis = await fetchEmojis();
  if (emojis.length === 0) return;

  const emojiMap = new Map(emojis.map(e => [e.name, e.url]));
  const regex = /:([a-zA-Z0-9_]+):(?![a-zA-Z0-9])/g;

  const walker = document.createTreeWalker(tweetText, NodeFilter.SHOW_TEXT, null);
  const textNodes: Text[] = [];
  let node;
  while ((node = walker.nextNode())) {
    textNodes.push(node as Text);
  }

  for (const textNode of textNodes) {
    const text = textNode.nodeValue;
    if (!text || !regex.test(text)) continue;

    regex.lastIndex = 0;
    const fragment = document.createDocumentFragment();
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(text)) !== null) {
      const emojiName = match[1];
      const emojiUrl = emojiMap.get(emojiName);

      if (emojiUrl) {
        if (match.index > lastIndex) {
          fragment.appendChild(document.createTextNode(text.substring(lastIndex, match.index)));
        }

        const img = document.createElement('img');
        img.alt = `:${emojiName}:`;
        img.style.display = 'inline-block';
        img.style.height = '2em';
        img.style.verticalAlign = 'middle';
        img.style.margin = '0 0.05em';
        img.style.cursor = 'pointer';
        
        browser.runtime.sendMessage({ type: 'fetchImage', url: emojiUrl }).then((dataUrl: unknown) => {
          if (typeof dataUrl === 'string') img.src = dataUrl;
        }).catch(console.error);

        img.addEventListener('mouseenter', () => {
          if (img.src) showZoomedEmoji(img);
        });
        
        img.addEventListener('mouseleave', () => {
          hideZoomedEmoji();
        });

        fragment.appendChild(img);
        lastIndex = regex.lastIndex;
      }
    }

    if (lastIndex < text.length) {
      fragment.appendChild(document.createTextNode(text.substring(lastIndex)));
    }
    
    if (lastIndex > 0) {
      textNode.parentNode?.replaceChild(fragment, textNode);
    }
  }
}

const collectMatchingElements = (root: HTMLElement, selector: string): HTMLElement[] => {
  const results: HTMLElement[] = [];
  if (root.matches(selector)) results.push(root);
  root.querySelectorAll(selector).forEach((el) => results.push(el as HTMLElement));
  return results;
};

const observer = new MutationObserver(mutations => {
  mutations.forEach(mutation => {
      if (mutation.type !== 'childList') return;
      mutation.addedNodes.forEach((node: any) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const element = node as HTMLElement;

        // 旧UIの投稿ボタン
        collectMatchingElements(element, oldButtonSelector).forEach((tweetButton) => {
          foundTweetButtonHandler(tweetButton);
        });

        // 新UIの投稿ボタン（コンポーザーまたはモーダルフッター配下のみ対象）
        collectMatchingElements(element, newPrimaryButtonSelector).forEach((button) => {
          if (isNewComposerPostButton(button)) {
            foundTweetButtonHandler(button);
          }
        });

        const postButton = element.matches(postButtonSelector) ? element : element.querySelector(postButtonSelector);
        if (postButton) foundPostButtonHandler(postButton as HTMLElement);
        
        const attachmentsImages = document.querySelectorAll(attachmentsImageSelector);
        if (attachmentsImages) { 
          attachmentsImages.forEach((attachmentsImage: any) => {
            foundAttachmentsImageHandler(attachmentsImage); 
          })
        }

        const tweets = document.querySelectorAll(tweetSelector);
        if (tweets) {
          tweets.forEach(tweet => {
            foundTweetHandler(tweet as HTMLElement);
          })
        }

        const tweetTexts = document.querySelectorAll(tweetTextSelector);
        if (tweetTexts) {
          tweetTexts.forEach(tweetText => {
            foundTweetTextHandler(tweetText as HTMLElement);
          })
        }
      });
  });
});

observer.observe(document.documentElement, { childList: true, subtree: true });
