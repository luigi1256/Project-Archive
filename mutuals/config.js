import { SimplePool, nip19 } from 'https://cdn.jsdelivr.net/npm/nostr-tools/+esm';

export const INITIAL_RELAYS = [
    'wss://offchain.pub/',
    'wss://nos.lol',
    'wss://relay.nostrverse.net',
];

export const pool = new SimplePool();

export const state = {
    targetPubkey: null,
    queryRelays: [...INITIAL_RELAYS],
    firstDegreeData: new Map(),
    directFollowingSet: new Set(),
    mutualPubkeys: [],
    mutualOutboxes: new Map(),
    mutualStatuses: new Map(),
    eventsRegistry: new Map(),
    selectedAuthorFilter: null 
};

// ==========================================
// 1. HELPER & PARSER NIP (27, 19, Client)
// ==========================================

export function escapeHtml(str) {
    if (!str) return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export function getAvatarUrl(pictureUrl, pubkey) {
    if (pictureUrl && pictureUrl.startsWith('http')) return pictureUrl;
    return `https://www.gravatar.com/avatar/${pubkey}?s=200&d=identicon`;
}

export function parseRichContent(text) {
    if (!text) return '';

    let parsed = parseNip27Mentions(text);
    const urlRegex = /(https?:\/\/[^\s]+)/g;

    parsed = parsed.replace(urlRegex, (url) => {
        let cleanUrl = url.replace(/[.,)]+$/, '');
        let trailingPunctuation = url.slice(cleanUrl.length);

        const lowerUrl = cleanUrl.toLowerCase();

        if (lowerUrl.match(/\.(jpeg|jpg|gif|png|webp)(\?[^\s]*)?$/i)) {
            return `<a href="${cleanUrl}" target="_blank" rel="noopener noreferrer"><img src="${cleanUrl}" class="mt-2 rounded-xl max-h-80 w-full object-cover border border-gray-700 hover:opacity-95 transition" loading="lazy" alt="Embedded image"/></a>${trailingPunctuation}`;
        }

        if (lowerUrl.match(/\.(mp4|webm|mov)(\?[^\s]*)?$/i)) {
            return `<video controls class="mt-2 rounded-xl max-h-80 w-full bg-black border border-gray-700" preload="metadata"><source src="${cleanUrl}"></video>${trailingPunctuation}`;
        }

        return `<a href="${cleanUrl}" target="_blank" rel="noopener noreferrer" class="text-purple-400 hover:underline break-all">${cleanUrl}</a>${trailingPunctuation}`;
    });

    return parsed;
}

export function parseNip27Mentions(text) {
    if (!text) return '';
    const nostrUriRegex = /nostr:(npub1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+|note1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+|nevent1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+|nprofile1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+|naddr1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+)/g;
    
    return text.replace(nostrUriRegex, (match, entity) => {
        const shortEntity = entity.substring(0, 10) + '...';
        let href = '#';
        
        if (entity.startsWith('npub1') || entity.startsWith('nprofile1')) {
            href = `../profile.html?npub=${entity}`;
        } else {
            href = `../note.html?nevent=${entity}`;
        }

        return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="text-purple-400 hover:underline font-mono bg-purple-950/50 px-1 py-0.5 rounded border border-purple-800/60">@${shortEntity}</a>`;
    });
}

export function getClientBadge(tags) {
    if (!tags || !Array.isArray(tags)) return '';
    const clientTag = tags.find(t => t[0] === 'client' || (t[0] === 'a' && t[1]?.startsWith('31990:')));
    if (!clientTag) return '';

    let clientName = clientTag[1];
    if (clientTag[0] === 'a') {
        const parts = clientTag[1].split(':');
        clientName = parts[parts.length - 1] || 'App';
    }
    return `<span class="text-[9px] bg-gray-700 text-gray-300 px-1.5 py-0.5 rounded flex items-center space-x-1">📱 ${escapeHtml(clientName)}</span>`;
}

export function encodeEventLink(event) {
    try {
        const relays = state.mutualOutboxes.get(event.pubkey)?.slice(0, 2) || INITIAL_RELAYS.slice(0, 2);
        const nevent = nip19.neventEncode({ id: event.id, author: event.pubkey, relays });
        return {
            nevent,
            externalUrl: `../note.html?nevent=${nevent}`
        };
    } catch (e) {
        return { nevent: event.id, externalUrl: `../note.html?nevent=${event.id}` };
    }
}

// ==========================================
// 2. JSON VIEWER WIDGET GLOBALE
// ==========================================

window.currentWidgetData = null;

window.openJsonWidget = function(title = "Struttura JSON", eventId = null) {
    if (eventId && state.eventsRegistry.has(eventId)) {
        window.currentWidgetData = state.eventsRegistry.get(eventId);
    }

    const titleEl = document.getElementById('widgetTitle');
    const contentEl = document.getElementById('widgetJsonContent');
    const widgetEl = document.getElementById('jsonViewerWidget');
    const overlayEl = document.getElementById('widgetOverlay');

    if (titleEl) titleEl.innerText = title;
    if (contentEl) {
        contentEl.innerHTML = escapeHtml(JSON.stringify(window.currentWidgetData, null, 2));
    }
    if (widgetEl) widgetEl.classList.remove('hidden');
    if (overlayEl) overlayEl.classList.remove('hidden');
};

window.closeJsonWidget = function() {
    document.getElementById('jsonViewerWidget')?.classList.add('hidden');
    document.getElementById('widgetOverlay')?.classList.add('hidden');
};

export function renderEventActionButtons(event) {
    state.eventsRegistry.set(event.id, event);
    const { externalUrl } = encodeEventLink(event);

    return `
        <div class="flex items-center space-x-2">
            <a href="${externalUrl}" target="_blank" rel="noopener noreferrer" title="Apri" class="text-[10px] bg-gray-700/70 hover:bg-purple-700 text-gray-300 hover:text-white px-2 py-0.5 rounded transition">
                ↗ nevent
            </a>
            <button onclick="openJsonWidget('Evento Kind ${event.kind}', '${event.id}')" class="text-[10px] bg-gray-700/70 hover:bg-gray-600 text-purple-300 px-2 py-0.5 rounded transition cursor-pointer">
                { } JSON
            </button>
        </div>
    `;
}

export function normalizeRelayUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
}

export function addRelayToQueryList(url, maxTotal = 50) {
    const clean = normalizeRelayUrl(url);
    if (!clean || !clean.startsWith('wss://')) return false;
    if (!Array.isArray(state.queryRelays)) {
        state.queryRelays = [...INITIAL_RELAYS].map(normalizeRelayUrl);
    }

    const normalizedExisting = new Set(state.queryRelays.map(normalizeRelayUrl));
    if (normalizedExisting.has(clean)) return false;
    if (state.queryRelays.length >= maxTotal) return false;

    state.queryRelays.push(clean);
    return true;
}

export function getTargetRelays() {
    const relays = [
        ...INITIAL_RELAYS.map(normalizeRelayUrl),
        ...(Array.isArray(state.queryRelays) ? state.queryRelays.map(normalizeRelayUrl) : [])
    ];
    state.mutualOutboxes.forEach((outboxes) => {
        if (Array.isArray(outboxes)) {
            outboxes.slice(0, 2).forEach((r) => {
                const clean = normalizeRelayUrl(r);
                if (clean.startsWith('wss://')) relays.push(clean);
            });
        }
    });
    return Array.from(new Set(relays.filter(Boolean)));
}