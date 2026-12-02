import { nip19 } from 'https://cdn.jsdelivr.net/npm/nostr-tools/+esm';

const searchBar = document.getElementById("searchBar");
const searchButton = document.getElementById("searchButton");
const library = document.getElementById("library");
const resultsDiv = document.getElementById("results");
const loadingDiv = document.getElementById("loading");
const libraryTitle = document.getElementById("libraryTitle");
const tagCloudFooter = document.getElementById("tagCloudFooter");
const tagCloudContainer = document.getElementById("tagCloudContainer");
const activeLayoutBadge = document.getElementById("activeLayoutBadge");
const shelf = document.getElementById("shelf");

let allCollectedEvents = [];
let collectedNotesByAuthor = new Map();
let currentLoadedTagsSet = new Set();
let excludedTagsSet = new Set();
let authorMetadataCache = new Map();
let currentActiveTags = [];
let forcedLayoutMode = 'auto';

window.toggleShelf = function () {
  if (shelf) shelf.classList.toggle("collapsed");
};

function getEventTags(ev) {
  const tags = new Set();
  if (Array.isArray(ev.tags)) {
    ev.tags.forEach(t => {
      if (t[0] === 't' && t[1]) tags.add(t[1].toLowerCase().trim());
    });
  }
  if (ev.content) {
    const matches = ev.content.matchAll(/(^|\s)#([a-zA-Z0-9_]+)/g);
    for (const m of matches) {
      tags.add(m[2].toLowerCase());
    }
  }
  return tags;
}

function isEventExcluded(ev) {
  if (excludedTagsSet.size === 0) return false;
  const evTags = getEventTags(ev);
  for (const ex of excludedTagsSet) {
    if (evTags.has(ex)) return true;
  }
  return false;
}

function parseNostrContent(content) {
  if (!content) return '';

  let parsed = content.replace(/nostr:(note1[0-9a-z]+|nevent1[0-9a-z]+|npub1[0-9a-z]+|nprofile1[0-9a-z]+|naddr1[0-9a-z]+)/gi, (match, entity) => {
    let url = '#';
    let label = entity.substring(0, 10) + '...';
    if (entity.startsWith('npub') || entity.startsWith('nprofile')) {
      label = '👤 ' + label;
      url = `profile.html?npub=${entity}`;
    } else if (entity.startsWith('note') || entity.startsWith('nevent')) {
      label = '💬 ' + label;
      url = `Tagnote.html?nevent=${entity}`;
    } else if (entity.startsWith('naddr')) {
      label = '📚 ' + label;
      url = `modfile.html?naddr=${entity}`;
    }
    return `<a href="${url}" target="_blank" class="nostr-entity-badge">${label}</a>`;
  });

  const hashtagRegex = /(^|\s)#([a-zA-Z0-9_]+)/g;
  parsed = parsed.replace(hashtagRegex, (match, space, tag) => {
    const lowerTag = tag.toLowerCase();
    if (!excludedTagsSet.has(lowerTag)) {
      currentLoadedTagsSet.add(lowerTag);
    }
    return `${space}<a href="readtag.html?t=${tag}" target="_blank" class="nostr-hashtag">#${tag}</a>`;
  });

  const urlRegex = /(https?:\/\/[^\s]+)/g;
  parsed = parsed.replace(urlRegex, (url) => {
    let cleanUrl = url.replace(/[.,!?)]$/, '');
    let trailing = url.slice(cleanUrl.length);

    if (cleanUrl.includes('njump.to') || cleanUrl.includes('njump.me')) return url;
    let lower = cleanUrl.toLowerCase();

    let typeBadge = "🔗";
    if (lower.match(/\.(jpeg|jpg|gif|png|webp|svg)(\?.*)?$/i) || lower.includes('image') || lower.includes('imgur') || lower.includes('primal.net/media')) {
      typeBadge = "🖼️";
    } else if (lower.match(/\.(mp4|webm|mov|ogg)(\?.*)?$/i) || lower.includes('youtube.com') || lower.includes('youtu.be')) {
      typeBadge = "🎬";
    }
    let displayUrl = cleanUrl.replace(/^https?:\/\/(www\.)?/, '');
    if (displayUrl.length > 25) displayUrl = displayUrl.substring(0, 22) + '...';

    return `<a href="${cleanUrl}" target="_blank" class="nostr-link-badge"><span>${typeBadge}</span> ${displayUrl}</a>${trailing}`;
  });

  return parsed;
}

function determineBestLayout(tags, events) {
  if (forcedLayoutMode !== 'auto') return forcedLayoutMode;

  const mediaKeywords = ['food', 'art', 'photo', 'photography', 'meme', 'nature', 'travel', 'fashion', 'lunch', 'recipe'];
  const linkKeywords = ['link', 'news', 'blog', 'article', 'science', 'bitcoin', 'nostr', 'dev', 'code'];

  const hasMediaKeyword = tags.some(t => mediaKeywords.includes(t));
  const hasLinkKeyword = tags.some(t => linkKeywords.includes(t));

  let imageCount = 0;
  let linkCount = 0;

  events.forEach(ev => {
    if (ev.content.match(/https?:\/\/[^\s]+\.(jpeg|jpg|gif|png|webp)/i) || ev.content.includes('primal.net/media')) {
      imageCount++;
    }
    if (ev.content.match(/https?:\/\/[^\s]+/g) && !ev.content.match(/\.(jpeg|jpg|gif|png|webp)/i)) {
      linkCount++;
    }
  });

  if (hasMediaKeyword || imageCount > events.length * 0.25) {
    return 'grid';
  } else if (hasLinkKeyword || linkCount > events.length * 0.4) {
    return 'links';
  }

  return 'feed';
}

window.switchLayout = function (mode) {
  forcedLayoutMode = mode;
  activeLayoutBadge.textContent = `Layout: ${mode.toUpperCase()} ${forcedLayoutMode === 'auto' ? '(Auto)' : '(Custom)'}`;
  renderCurrentLayout();
};

window.executeTagReader = function (rawInput) {
  if (!rawInput) return;

  let tags = rawInput
    .split(/[\s,]+/)
    .map(t => t.replace(/^#/, "").trim().toLowerCase())
    .filter(t => t.length > 0);

  if (tags.length === 0) return;

  currentActiveTags = tags;
  currentLoadedTagsSet.clear();
  tags.forEach(t => currentLoadedTagsSet.add(t));
  const tagQueryString = tags.join(",");

  if (library) library.style.display = "block";
  if (libraryTitle) libraryTitle.textContent = `Tags: #${tags.join(" #")}`;

  let books = JSON.parse(localStorage.getItem("nostr_shelf")) || {};
  let shelfKey = `#${tagQueryString}`;
  if (!books[shelfKey]) {
    books[shelfKey] = { label: `🏷️ #${tags[0]}${tags.length > 1 ? '...' : ''}`, type: 'tags' };
    localStorage.setItem("nostr_shelf", JSON.stringify(books));
    if (typeof renderShelf === 'function') renderShelf();
  }

  const newUrl = `${window.location.pathname}?t=${encodeURIComponent(tagQueryString)}`;
  window.history.pushState({ path: newUrl }, '', newUrl);

  allCollectedEvents = [];
  collectedNotesByAuthor.clear();
  forcedLayoutMode = 'auto';

  if (resultsDiv) resultsDiv.innerHTML = "";
  if (tagCloudFooter) tagCloudFooter.style.display = "none";

  fetchNostrTags(tags);
  if (searchBar) searchBar.value = "";
};


window.excludeTag = function (tagToRemove) {
  const cleanTag = tagToRemove.toLowerCase().trim();
  if (currentActiveTags.includes(cleanTag)) return; 

  excludedTagsSet.add(cleanTag);
  currentLoadedTagsSet.delete(cleanTag);
  allCollectedEvents = allCollectedEvents.filter(ev => !isEventExcluded(ev));

  collectedNotesByAuthor.clear();
  currentLoadedTagsSet.clear();
  currentActiveTags.forEach(t => currentLoadedTagsSet.add(t));

  allCollectedEvents.forEach(ev => {
    if (!collectedNotesByAuthor.has(ev.pubkey)) {
      collectedNotesByAuthor.set(ev.pubkey, []);
    }
    collectedNotesByAuthor.get(ev.pubkey).push(ev);

    getEventTags(ev).forEach(t => {
      if (!excludedTagsSet.has(t)) currentLoadedTagsSet.add(t);
    });
  });

  renderCurrentLayout();
  updateTagCloudFooter();
};

window.restoreExcludedTag = function (tagToRestore) {
  const cleanTag = tagToRestore.toLowerCase().trim();
  excludedTagsSet.delete(cleanTag);
  allCollectedEvents = [];
  collectedNotesByAuthor.clear();
  currentLoadedTagsSet.clear();
  currentActiveTags.forEach(t => currentLoadedTagsSet.add(t));

  if (resultsDiv) resultsDiv.innerHTML = "";
  fetchNostrTags(currentActiveTags);
};

window.closeLibrary = function () {
  if (library) library.style.display = "none";
  const cleanUrl = window.location.pathname;
  window.history.pushState({ path: cleanUrl }, '', cleanUrl);
};

const dismissedNotes = getDismissedNotes();
function getDismissedNotes() {
  return new Set(JSON.parse(localStorage.getItem("baita_dismissed") || "[]"));
}

window.dismissNote = function (eventId) {
  let dismissed = JSON.parse(localStorage.getItem("baita_dismissed") || "[]");
  if (!dismissed.includes(eventId)) {
    dismissed.push(eventId);
    if (dismissed.length > 50) dismissed.shift();
    localStorage.setItem("baita_dismissed", JSON.stringify(dismissed));
  }
  allCollectedEvents = allCollectedEvents.filter(n => n.id !== eventId);
  collectedNotesByAuthor.forEach((notes, pubkey) => {
    const remaining = notes.filter(n => n.id !== eventId);
    if (remaining.length === 0) {
      collectedNotesByAuthor.delete(pubkey);
    } else {
      collectedNotesByAuthor.set(pubkey, remaining);
    }
  });
  renderCurrentLayout();
};

function handleNewNote(ev) {
  if (isEventExcluded(ev)) return;
  if (loadingDiv) loadingDiv.classList.add("hidden");

  if (!allCollectedEvents.some(n => n.id === ev.id)) {
    allCollectedEvents.push(ev);
    allCollectedEvents.sort((a, b) => b.created_at - a.created_at);
  }

  if (!collectedNotesByAuthor.has(ev.pubkey)) {
    collectedNotesByAuthor.set(ev.pubkey, []);
  }
  let authorNotes = collectedNotesByAuthor.get(ev.pubkey);
  if (!authorNotes.some(n => n.id === ev.id)) {
    authorNotes.push(ev);
    authorNotes.sort((a, b) => b.created_at - a.created_at);
  }

  getEventTags(ev).forEach(t => {
    if (!excludedTagsSet.has(t)) currentLoadedTagsSet.add(t);
  });

  renderCurrentLayout();
  updateTagCloudFooter();
}

function renderCurrentLayout() {
  const layout = determineBestLayout(currentActiveTags, allCollectedEvents);
  activeLayoutBadge.textContent = `Layout: ${layout.toUpperCase()} ${forcedLayoutMode === 'auto' ? '(Auto)' : '(Custom)'}`;
  resultsDiv.className = "";

  if (allCollectedEvents.length === 0) {
    resultsDiv.style.display = "block";
    resultsDiv.innerHTML = `<div style="text-align:center; padding: 2rem; font-size: 12px; color: var(--nostur-text-muted);">No notes remaining after tag filters.</div>`;
    return;
  }

  if (layout === 'grid') {
    renderImageGridLayout();
  } else if (layout === 'links') {
    renderLinksCardsLayout();
  } else {
    renderAuthorFeedLayout();
  }
}

function renderImageGridLayout() {
  if (!resultsDiv) return;
  resultsDiv.style.display = "grid";
  resultsDiv.style.gridTemplateColumns = "repeat(auto-fill, minmax(260px, 1fr))";
  resultsDiv.style.gap = "1rem";

  resultsDiv.innerHTML = allCollectedEvents.map(ev => {
    const formattedContent = parseNostrContent(ev.content);
    let nevent = nip19.neventEncode({ id: ev.id });
    let meta = authorMetadataCache.get(ev.pubkey) || { name: 'Anon', picture: '' };

    let imgMatch = ev.content.match(/(https?:\/\/[^\s]+\.(jpeg|jpg|gif|png|webp)(\?.*)?)/i) || ev.content.match(/(https?:\/\/[^\s]*primal\.net\/media[^\s]*)/i);
    let imgHtml = imgMatch ? `<div style="margin-bottom: 10px; overflow: hidden; border-radius: 8px; height: 160px; background: #000;"><img src="${imgMatch[0]}" style="width: 100%; height: 100%; object-fit: cover;" loading="lazy"></div>` : '';

    return `
        <div id="note-${ev.id}" class="reddit-card">
            <div>
                ${imgHtml}
                <div style="font-size: 12px; color: var(--nostur-text); line-height: 1.4; margin-bottom: 10px; word-break: break-word;">${formattedContent}</div>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: var(--nostur-text-muted); border-top: 1px solid var(--nostur-card-border); padding-top: 8px;">
                <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 120px;">👤 ${meta.name}</span>
                <div style="display: flex; gap: 8px;">
                    <a href="Tagnote.html?nevent=${nevent}" target="_blank" style="color: var(--nostur-accent-purple);">View ↗</a>
                    <button onclick="dismissNote('${ev.id}')" style="background: transparent; border: none; color: var(--nostur-text-muted); cursor: pointer; padding: 0;">✕</button>
                </div>
            </div>
        </div>`;
  }).join('');
}

function renderLinksCardsLayout() {
  if (!resultsDiv) return;
  resultsDiv.style.display = "flex";
  resultsDiv.style.flexDirection = "column";
  resultsDiv.style.gap = "10px";

  resultsDiv.innerHTML = allCollectedEvents.map(ev => {
    const formattedContent = parseNostrContent(ev.content);
    let nevent = nip19.neventEncode({ id: ev.id });
    let meta = authorMetadataCache.get(ev.pubkey) || { name: 'Anon', picture: '' };

    return `
        <div id="note-${ev.id}" class="reddit-card" style="flex-direction: row; justify-content: space-between; align-items: center; gap: 15px;">
            <div style="flex: 1;">
                <div style="font-size: 12px; color: var(--nostur-text); margin-bottom: 6px;">${formattedContent}</div>
                <div style="font-size: 11px; color: var(--nostur-text-muted); display: flex; gap: 8px;">
                    <span>By <strong style="color: var(--nostur-text);">${meta.name}</strong></span>
                    <span>•</span>
                    <span>${new Date(ev.created_at * 1000).toLocaleDateString()}</span>
                </div>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
                <a href="Tagnote.html?nevent=${nevent}" target="_blank" class="publish" style="padding: 6px 12px; font-size: 11px; text-decoration: none;">Open ↗</a>
                <button onclick="dismissNote('${ev.id}')" style="background: transparent; border: none; color: var(--nostur-text-muted); cursor: pointer;">✕</button>
            </div>
        </div>`;
  }).join('');
}

function renderAuthorFeedLayout() {
  if (!resultsDiv) return;
  resultsDiv.style.display = "grid";
  resultsDiv.style.gridTemplateColumns = "repeat(auto-fill, minmax(300px, 1fr))";
  resultsDiv.style.gap = "16px";
  resultsDiv.innerHTML = "";

  collectedNotesByAuthor.forEach((notesArray, pubkey) => {
    if (notesArray.length === 0) return;

    let npub = nip19.npubEncode(pubkey);
    let shortNpub = npub.substring(0, 10) + '...' + npub.substring(npub.length - 4);

    let meta = authorMetadataCache.get(pubkey) || { name: shortNpub, picture: '' };
    let displayName = meta.name || shortNpub;

    const latestNotes = notesArray.slice(0, 5);

    let notesHtml = latestNotes.map(ev => {
      const formattedContent = parseNostrContent(ev.content);
      let nevent = nip19.neventEncode({ id: ev.id });
      let noteLink = `Tagnote.html?nevent=${nevent}`;

      return `
        <div id="note-${ev.id}" class="mini-note-card">
          <div style="margin-bottom: 8px; line-height: 1.4;">${formattedContent}</div>
          <div style="display: flex; justify-content: space-between; align-items: center; font-size: 10px; color: var(--nostur-text-muted); border-top: 1px solid rgba(255,255,255,0.05); padding-top: 6px;">
            <span>${new Date(ev.created_at * 1000).toLocaleDateString()}</span>
            <div style="display: flex; gap: 8px;">
              <a href="${noteLink}" target="_blank" style="color: var(--nostur-accent-purple);">Open ↗</a>
              <button type="button" onclick="dismissNote('${ev.id}')" style="background: transparent; border: none; color: var(--nostur-text-muted); cursor: pointer; padding: 0;">✕</button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    const authorCard = document.createElement("div");
    authorCard.className = "author-column-card";

    authorCard.innerHTML = `
      <div class="author-header">
        <a href="profile.html?npub=${npub}" target="_blank" style="color: var(--nostur-accent-purple); text-decoration: none; font-weight: bold;">${displayName}</a>
        <span style="background: rgba(255,255,255,0.05); padding: 2px 6px; border-radius: 4px; font-size: 10px; color: var(--nostur-text-muted);">${notesArray.length}</span>
      </div>
      <div class="author-notes-container">
        ${notesHtml}
      </div>
    `;

    resultsDiv.appendChild(authorCard);
  });
}

function updateTagCloudFooter() {
  if (!tagCloudContainer || !tagCloudFooter) return;
  if (currentLoadedTagsSet.size === 0 && excludedTagsSet.size === 0) {
    tagCloudFooter.style.display = "none";
    return;
  }

  const activeCloudHtml = Array.from(currentLoadedTagsSet)
    .sort()
    .map(tag => {
      const isPrimary = currentActiveTags.includes(tag);
      const removeBtn = isPrimary
        ? ''
        : `<button type="button" onclick="excludeTag('${tag}')" title="Exclude #${tag} from results" style="background: transparent; border: none; color: var(--nostur-text-muted); cursor: pointer; padding: 0 0 0 6px; font-size: 10px; line-height: 1;">✕</button>`;

      return `
        <span style="display: inline-flex; align-items: center; font-size: 11px; background: rgba(255,255,255,0.04); color: var(--nostur-text); padding: 4px 8px; border-radius: 6px; border: 1px solid ${isPrimary ? 'var(--nostur-accent-purple)' : 'var(--nostur-card-border)'};">
          <a href="readtag.html?t=${tag}" onclick="event.preventDefault(); executeTagReader('${tag}');" style="color: inherit; text-decoration: none;">#${tag}</a>
          ${removeBtn}
        </span>`;
    })
    .join('');

  const excludedHtml = excludedTagsSet.size > 0
    ? `<div style="width: 100%; margin-top: 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
        <span style="font-size: 10px; color: var(--nostur-text-muted);">Excluded (click to restore):</span>
        ${Array.from(excludedTagsSet).sort().map(tag => `
          <button type="button" onclick="restoreExcludedTag('${tag}')" style="font-size: 10px; background: rgba(239,68,68,0.1); color: #f87171; padding: 2px 8px; border-radius: 6px; border: 1px solid rgba(239,68,68,0.25); cursor: pointer; text-decoration: line-through;">
            #${tag} ↺
          </button>
        `).join('')}
      </div>`
    : '';

  tagCloudContainer.innerHTML = activeCloudHtml + excludedHtml;
  tagCloudFooter.style.display = "block";
}

function fetchAuthorMetadata(pubkeysArray, Relays) {
  Relays.forEach(relayUrl => {
    let ws;
    try {
      ws = new WebSocket(relayUrl);
    } catch (e) { return; }

    ws.onopen = () => {
      ws.send(JSON.stringify(["REQ", "baita_metadata", { kinds: [0], authors: pubkeysArray }]));
    };
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data[0] === "EVENT") {
          const ev = data[2];
          try {
            const profile = JSON.parse(ev.content);
            authorMetadataCache.set(ev.pubkey, {
              name: profile.display_name || profile.name || '',
              picture: profile.picture || ''
            });
            renderCurrentLayout();
          } catch (err) { }
        } else if (data[0] === "EOSE") {
          ws.close();
        }
      } catch (err) { }
    };
  });
}

function fetchNostrTags(tagsArray) {
  if (loadingDiv) {
    loadingDiv.textContent = `⏳ Reading notes for #${tagsArray.join(", #")}...`;
    loadingDiv.classList.remove("hidden");
  }

  const Relays = [
    "wss://relay.coinos.io",
    "wss://wot.utxo.one",
    "wss://wot.nostr.net",
    "wss://relay.ditto.pub/"
  ];

  let seenEventIds = new Set();
  let activeConnections = Relays.length;
  let collectedPubkeys = new Set();
  const cutoffTimestamp = Math.floor(Date.now() / 1000) - (1 * 18 * 60 * 60);

  Relays.forEach(relayUrl => {
    let ws;
    try {
      ws = new WebSocket(relayUrl);
    } catch (e) {
      checkFinished();
      return;
    }

    ws.onopen = () => {
      let filter = { kinds: [1], "#t": tagsArray, since: cutoffTimestamp, limit: 60 };
      ws.send(JSON.stringify(["REQ", "baita_tag_reader", filter]));
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data[0] === "EVENT") {
          const ev = data[2];

          if (ev.kind === 1984) return;

          if (!seenEventIds.has(ev.id) && !dismissedNotes.has(ev.id) && !isEventExcluded(ev)) {
            seenEventIds.add(ev.id);
            collectedPubkeys.add(ev.pubkey);
            handleNewNote(ev);
          }
        } else if (data[0] === "EOSE") {
          ws.close();
        }
      } catch (err) { }
    };

    ws.onerror = () => checkFinished();
    ws.onclose = () => {
      checkFinished();
      if (collectedPubkeys.size > 0) {
        fetchAuthorMetadata(Array.from(collectedPubkeys), Relays);
      }
    };
  });

  function checkFinished() {
    activeConnections--;
    if (activeConnections <= 0) {
      if (loadingDiv) loadingDiv.classList.add("hidden");
      if (resultsDiv && allCollectedEvents.length === 0) {
        if (loadingDiv) {
          loadingDiv.textContent = `No notes found for tags: #${tagsArray.join(", #")}.`;
          loadingDiv.classList.remove("hidden");
        }
      }
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const urlParams = new URLSearchParams(window.location.search);
  const tagParam = urlParams.get('t');

  if (tagParam) {
    executeTagReader(tagParam);
  }

  if (searchButton) {
    searchButton.onclick = () => {
      const term = searchBar.value.trim();
      if (term) executeTagReader(term);
    };
  }

  if (searchBar) {
    searchBar.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const term = searchBar.value.trim();
        if (term) executeTagReader(term);
      }
    });
  }
});