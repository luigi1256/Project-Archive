import {
    INITIAL_RELAYS,
    pool,
    state,
    escapeHtml,
    getAvatarUrl,
    getTargetRelays,
    parseRichContent,
    parseNip27Mentions,
    getClientBadge,
    encodeEventLink,
    renderEventActionButtons,
    addRelayToQueryList,
    normalizeRelayUrl
} from './config.js';

import { nip19 } from 'https://cdn.jsdelivr.net/npm/nostr-tools/+esm';

function getLatestEventByAuthor(events) {
    const latest = new Map();
    for (const ev of events) {
        if (!ev?.pubkey) continue;
        const prev = latest.get(ev.pubkey);
        if (!prev || (ev.created_at ?? 0) > (prev.created_at ?? 0)) {
            latest.set(ev.pubkey, ev);
        }
    }
    return latest;
}

// ==========================================
// 3. SCANSIONE RETE WOT (1° GRADO E MUTUALS)
// ==========================================

export function initParams() {
    const urlParams = new URLSearchParams(window.location.search);
    const rawParam = (urlParams.get('npub') || urlParams.get('nprofile') || urlParams.get('pubkey') || '').trim();

    const welcomeEl = document.getElementById('welcomeName');
    const startBtn = document.getElementById('startBtn');

    if (!rawParam) {
        if (welcomeEl) welcomeEl.innerText = "No valid parameters specified in the URL.";
        if (startBtn) startBtn.style.display = 'none';
        return;
    }

    try {
        if (rawParam.startsWith('npub1') || rawParam.startsWith('nprofile1')) {
            const decoded = nip19.decode(rawParam);
            if (decoded.type === 'npub') {
                state.targetPubkey = decoded.data;
            } else if (decoded.type === 'nprofile') {
                state.targetPubkey = decoded.data.pubkey;
                if (Array.isArray(decoded.data.relays) && decoded.data.relays.length > 0) {
                    state.queryRelays = Array.from(new Set([...decoded.data.relays, ...INITIAL_RELAYS]));
                }
            }
        } else {
            state.targetPubkey = rawParam;
        }
    } catch (err) {
        console.warn("Invalid NIP-19 param:", err);
        state.targetPubkey = null;
    }

    if (!state.targetPubkey || !/^[0-9a-fA-F]{64}$/.test(state.targetPubkey)) {
        state.targetPubkey = null;
        if (welcomeEl) welcomeEl.innerText = "Unable to extract a valid public key.";
        if (startBtn) startBtn.style.display = 'none';
        return;
    }

    state.targetPubkey = state.targetPubkey.toLowerCase();

    const npub = nip19.npubEncode(state.targetPubkey);
    const backProfileEl = document.getElementById('backProfile');
    if (backProfileEl) {
        backProfileEl.href = `../profile.html?npub=${npub}`;
    }

    const cached = typeof getProfileFromCache === 'function' ? getProfileFromCache(state.targetPubkey) : null;
    const displayName = cached?.display_name || cached?.name || `${npub.substring(0, 12)}...`;
    if (welcomeEl) {
        welcomeEl.innerText = `Ready to open GM Morning Stream for ${displayName}`;
    }
}

export async function runSocialAnalysis() {
    if (!state.targetPubkey) return;

    document.getElementById('startContainer')?.classList.add('hidden');
    document.getElementById('loading')?.classList.remove('hidden');

    const setStatus = (text) => {
        const el = document.getElementById('loadingStatus');
        if (el) el.innerText = text;
    };

    try {
        setStatus("Fetching target user's follow list (Kind 3)...");
        const userContactEvents = await pool.querySync(state.queryRelays, {
            authors: [state.targetPubkey],
            kinds: [3],
            limit: 5
        });

        state.directFollowingSet.add(state.targetPubkey);
        const latestTargetContact = getLatestEventByAuthor(userContactEvents).get(state.targetPubkey);
        if (latestTargetContact) {
            latestTargetContact.tags.forEach(tag => {
                if (tag[0] === 'p' && tag[1]) state.directFollowingSet.add(tag[1].toLowerCase());
            });
        }

        const firstDegreeList = Array.from(state.directFollowingSet).filter(pk => pk !== state.targetPubkey);
        if (firstDegreeList.length === 0) {
            alert("No follow list found or user follows nobody.");
            location.reload();
            return;
        }

        setStatus(`Fetching profiles, follow lists & relay lists (10002) for ${firstDegreeList.length} accounts...`);
        const [profileEvents, secondDegreeEvents, relayListEvents] = await Promise.all([
            pool.querySync(state.queryRelays, { authors: firstDegreeList, kinds: [0] }),
            pool.querySync(state.queryRelays, { authors: firstDegreeList, kinds: [3] }),
            pool.querySync(state.queryRelays, { authors: firstDegreeList, kinds: [10002] })
        ]);

        const latestProfiles = getLatestEventByAuthor(profileEvents);
        const profilesMap = new Map();
        latestProfiles.forEach((ev, pk) => {
            try {
                profilesMap.set(pk, JSON.parse(ev.content));
            } catch (_) {}
        });

        const latestFollows = getLatestEventByAuthor(secondDegreeEvents);
        const followListsByAuthor = new Map();
        latestFollows.forEach((ev, pk) => {
            const follows = new Set();
            ev.tags.forEach(t => {
                if (t[0] === 'p' && t[1]) follows.add(t[1].toLowerCase());
            });
            followListsByAuthor.set(pk, follows);
        });

        const latestRelays = getLatestEventByAuthor(relayListEvents);
        latestRelays.forEach((ev, pk) => {
            const outboxes = [];
            ev.tags.forEach(t => {
                if (t[0] === 'r' && t[1]) {
                    const relayUrl = normalizeRelayUrl ? normalizeRelayUrl(t[1].trim()) : t[1].trim();
                    const marker = t[2];
                    if (relayUrl && relayUrl.startsWith('wss://') && (!marker || marker === 'write')) {
                        outboxes.push(relayUrl);
                        if (typeof addRelayToQueryList === 'function') addRelayToQueryList(relayUrl);
                    }
                }
            });
            if (outboxes.length > 0) state.mutualOutboxes.set(pk, outboxes);
        });

        if (typeof renderRelaysList === 'function') {
            renderRelaysList();
        }

        state.firstDegreeData.clear();
        firstDegreeList.forEach(pk => {
            const prof = profilesMap.get(pk) || {};
            const followSet = followListsByAuthor.get(pk) || new Set();
            const size = followSet.size;

            let category = 'notfound';
            if (followListsByAuthor.has(pk)) {
                if (size > 1000) category = 'gt1000';
                else if (size >= 500) category = '500to1000';
                else category = 'lt500';
            }

            const npub = nip19.npubEncode(pk);
            state.firstDegreeData.set(pk, {
                pubkey: pk,
                npub,
                name: prof.name || prof.display_name || `${npub.substring(0, 10)}...`,
                picture: getAvatarUrl(prof.picture, pk),
                followList: followSet,
                size,
                category,
                followsTarget: followSet.has(state.targetPubkey),
                excluded: false,
                isMutual: true
            });
        });

        updateMutualPool();
        if (typeof renderCategorizedLists === 'function') renderCategorizedLists();
        if (typeof recalculateMetrics === 'function') recalculateMetrics();

        const cachedTarget = typeof getProfileFromCache === 'function' ? getProfileFromCache(state.targetPubkey) : null;
        const targetNameEl = document.getElementById('targetName');
        if (targetNameEl) {
            targetNameEl.innerText =
                cachedTarget?.display_name || cachedTarget?.name || `User ${nip19.npubEncode(state.targetPubkey).substring(0, 10)}...`;
        }
        const targetStatusEl = document.getElementById('targetStatus');
        if (targetStatusEl) {
            targetStatusEl.innerText = `GM Stream Ready • ${state.mutualPubkeys.length} Mutuals active`;
        }

        document.getElementById('loading')?.classList.add('hidden');
        document.getElementById('socialContainer')?.classList.remove('hidden');

        await Promise.all([
            typeof loadMorningData === 'function' ? loadMorningData() : Promise.resolve(),
            typeof loadCommentsData === 'function' ? loadCommentsData() : Promise.resolve()
        ]);
    } catch (err) {
        console.error(err);
        alert("Error during network scan.");
        location.reload();
    }
}

export function updateMutualPool() {
    state.mutualPubkeys = [];
    state.firstDegreeData.forEach((data) => {
        if (!data.excluded && data.followsTarget) {
            state.mutualPubkeys.push(data.pubkey);
        }
    });
}

// ==========================================
// 4. GM MORNING STREAM (KIND 1, 6, 7, 30315)
// ==========================================

function isValidPubkey(pk) {
    return typeof pk === 'string' && /^[0-9a-fA-F]{64}$/.test(pk);
}

function isSafeUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    const trimmed = url.trim();
    return trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('../') || trimmed.startsWith('./') || trimmed.startsWith('/');
}

export async function loadMorningData() {
    if (!Array.isArray(state.mutualPubkeys) || state.mutualPubkeys.length === 0) return;

    const targetRelays = typeof getTargetRelays === 'function' ? getTargetRelays() : state.queryRelays;
    const eightHoursAgo = Math.floor(Date.now() / 1000) - (8 * 60 * 60);
    const feedContainer = document.getElementById('feedPostsList');
    const statusContainer = document.getElementById('horizontalStatusesList');

    if (feedContainer) {
        feedContainer.innerHTML = `<p class="text-xs text-purple-300 italic p-4 text-center">Brewing your GM morning feed...</p>`;
    }
    if (statusContainer) {
        statusContainer.innerHTML = `<p class="text-xs text-purple-300 italic p-2">Loading statuses...</p>`;
    }

    try {
        const [statusEvents, streamEvents] = await Promise.all([
            pool.querySync(targetRelays, { authors: state.mutualPubkeys, kinds: [30315], limit: 50 }),
            pool.querySync(targetRelays, { authors: state.mutualPubkeys, kinds: [1, 6, 7], since: eightHoursAgo, limit: 60 })
        ]);

        if (state.eventsRegistry instanceof Map) {
            for (const ev of [...statusEvents, ...streamEvents]) {
                if (ev?.id) state.eventsRegistry.set(ev.id, ev);
            }
        } else if (Array.isArray(state.eventsRegistry)) {
            const existingIds = new Set(state.eventsRegistry.map(e => e?.id));
            for (const ev of [...statusEvents, ...streamEvents]) {
                if (ev?.id && !existingIds.has(ev.id)) {
                    state.eventsRegistry.push(ev);
                    existingIds.add(ev.id);
                }
            }
        }

        state.mutualStatuses.clear();
        statusEvents.forEach(ev => {
            const pk = ev.pubkey?.toLowerCase();
            if (!pk) return;
            const prev = state.mutualStatuses.get(pk);
            if (!prev || prev.created_at < ev.created_at) {
                state.mutualStatuses.set(pk, { content: ev.content, created_at: ev.created_at });
            }
        });

        renderHorizontalStatuses();

        const uniqueStreamMap = new Map();
        streamEvents.forEach(ev => {
            if (ev?.id) uniqueStreamMap.set(ev.id, ev);
        });

        let uniqueStream = Array.from(uniqueStreamMap.values()).sort((a, b) => b.created_at - a.created_at);

        if (state.selectedAuthorFilter) {
            uniqueStream = uniqueStream.filter(ev => ev.pubkey?.toLowerCase() === state.selectedAuthorFilter.toLowerCase());
        }

        if (feedContainer) feedContainer.innerHTML = '';

        if (uniqueStream.length === 0) {
            if (feedContainer) {
                feedContainer.innerHTML = `<p class="text-xs text-gray-500 italic p-4 text-center">No activity found from your mutuals in the last 8 hours. GM!</p>`;
            }
            return;
        }

        uniqueStream.forEach(ev => {
            const authorData = state.firstDegreeData.get(ev.pubkey?.toLowerCase());
            if (!authorData) return;

            const dateStr = new Date(ev.created_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const card = document.createElement('div');
            card.className = "bg-gray-800 border border-gray-700 rounded-2xl p-4 shadow-xl space-y-2";

            let badge = '<span class="text-[9px] bg-purple-950 text-purple-300 border border-purple-800 px-1.5 py-0.5 rounded">Note</span>';
            let contentBody = parseRichContent(escapeHtml(ev.content || ''));

            if (ev.kind === 6) {
                badge = '<span class="text-[9px] bg-blue-950 text-blue-300 border border-blue-800 px-1.5 py-0.5 rounded">🔁 Repost</span>';
                contentBody = formatRepostContent(ev);
            } else if (ev.kind === 7) {
                badge = '<span class="text-[9px] bg-rose-950 text-rose-300 border border-rose-800 px-1.5 py-0.5 rounded">Reaction / Like</span>';
                const emoji = (!ev.content || ev.content.trim() === '+') ? '❤️' : escapeHtml(ev.content.trim());
                contentBody = `Reacted with <span class="font-bold text-white text-base">${emoji}</span> to a post`;
            }

            const clientBadge = typeof getClientBadge === 'function' ? getClientBadge(ev.tags || []) : '';
            const actionButtons = typeof renderEventActionButtons === 'function' ? renderEventActionButtons(ev) : '';
            const avatarSrc = isSafeUrl(authorData.picture) ? escapeHtml(authorData.picture) : '';

            card.innerHTML = `
                <div class="flex items-center justify-between flex-wrap gap-2">
                    <div class="flex items-center space-x-2.5">
                        ${avatarSrc ? `<img src="${avatarSrc}" class="w-8 h-8 rounded-full object-cover shrink-0" alt="Avatar">` : ''}
                        <div>
                            <h4 class="text-xs font-bold text-white">${escapeHtml(authorData.name)}</h4>
                            <span class="text-[10px] text-gray-400">${dateStr} • Mutual GM</span>
                        </div>
                    </div>
                    <div class="flex items-center space-x-2">
                        ${clientBadge}
                        ${badge}
                        ${actionButtons}
                    </div>
                </div>
                <div class="text-sm text-gray-200 whitespace-pre-wrap leading-relaxed pl-10">${contentBody}</div>
            `;
            if (feedContainer) feedContainer.appendChild(card);
        });
    } catch (err) {
        console.error("Error loading morning data:", err);
        if (feedContainer) {
            feedContainer.innerHTML = `<p class="text-xs text-rose-400 p-4 text-center">Failed to load morning stream from relays.</p>`;
        }
    }
}

export function formatRepostContent(ev) {
    try {
        if (ev.content && ev.content.trim() !== '') {
            let repostedEvent;
            try {
                repostedEvent = JSON.parse(ev.content);
            } catch (_) {
                return `<span class="italic text-gray-400">Reposted:</span><br/>${parseRichContent(escapeHtml(ev.content))}`;
            }

            const rawPubkey = repostedEvent?.pubkey?.toLowerCase();
            const origPubkey = isValidPubkey(rawPubkey) ? rawPubkey : null;
            const origAuthor = origPubkey ? state.firstDegreeData.get(origPubkey) : null;
            const origName = origAuthor
                ? escapeHtml(origAuthor.name)
                : (origPubkey ? `${nip19.npubEncode(origPubkey).substring(0, 12)}...` : 'Unknown');
            const origText = parseRichContent(escapeHtml(repostedEvent?.content || ''));
            const origAvatar = origAuthor && isSafeUrl(origAuthor.picture)
                ? `<img src="${escapeHtml(origAuthor.picture)}" class="w-4 h-4 rounded-full object-cover" alt="">`
                : '';

            return `
                <div class="mt-1 p-3 rounded-xl bg-gray-900/80 border border-gray-700/80 space-y-1">
                    <div class="flex items-center space-x-2">
                        ${origAvatar}
                        <span class="text-[11px] font-bold text-blue-300">@${origName}</span>
                    </div>
                    <div class="text-xs text-gray-200 whitespace-pre-wrap leading-relaxed">${origText}</div>
                </div>
            `;
        } else {
            const pTag = (ev.tags || []).find(t => t[0] === 'p');
            const rawPk = pTag?.[1]?.toLowerCase();
            const origPubkey = isValidPubkey(rawPk) ? rawPk : null;
            const origAuthor = origPubkey ? state.firstDegreeData.get(origPubkey) : null;
            const origName = origAuthor
                ? escapeHtml(origAuthor.name)
                : (origPubkey ? `${origPubkey.substring(0, 8)}...` : 'a note');
            return `<span class="italic text-gray-400">Reposted a note from <strong class="text-blue-300">@${origName}</strong></span>`;
        }
    } catch (e) {
        console.error("Errore nel formato del repost:", e);
        return `<span class="italic text-gray-400">Reposted content unavailable</span>`;
    }
}

export function renderHorizontalStatuses() {
    const container = document.getElementById('horizontalStatusesList');
    if (!container) return;
    container.innerHTML = '';

    if (!Array.isArray(state.mutualPubkeys) || state.mutualPubkeys.length === 0) {
        container.innerHTML = `<p class="text-xs text-gray-500 italic p-2">No mutuals available.</p>`;
        return;
    }

    const userReactions = new Map();
    const userLatestEvent = new Map();

    const registryIterable = state.eventsRegistry instanceof Map
        ? state.eventsRegistry.values()
        : (Array.isArray(state.eventsRegistry) ? state.eventsRegistry : []);

    for (const ev of registryIterable) {
        const pk = ev?.pubkey?.toLowerCase();
        if (!pk || !state.mutualPubkeys.includes(pk)) continue;

        const prevLatest = userLatestEvent.get(pk);
        if (!prevLatest || prevLatest.created_at < ev.created_at) {
            userLatestEvent.set(pk, ev);
        }

        if (ev.kind === 7) {
            if (!userReactions.has(pk)) {
                userReactions.set(pk, []);
            }
            const emoji = (!ev.content || ev.content.trim() === '+') ? '❤️' : ev.content.trim();
            if ([...emoji].length <= 3) {
                userReactions.get(pk).push(emoji);
            }
        }
    }

    const sortedMutuals = [...state.mutualPubkeys].sort((a, b) => {
        const countA = userReactions.get(a)?.length || 0;
        const countB = userReactions.get(b)?.length || 0;
        return countB - countA;
    });

    sortedMutuals.forEach(pk => {
        const authorData = state.firstDegreeData.get(pk);
        if (!authorData) return;

        const statusObj = state.mutualStatuses.get(pk);
        const statusText = statusObj?.content ? statusObj.content : "GM ☕";

        const reactionsList = userReactions.get(pk) || [];
        const recentEmojis = [...new Set(reactionsList)].slice(0, 3).map(e => escapeHtml(e)).join(' ');

        const latestEv = userLatestEvent.get(pk);
        let targetUrl = `../profile.html?npub=${authorData.npub}`;

        if (latestEv && typeof encodeEventLink === 'function') {
            const encoded = encodeEventLink(latestEv);
            if (encoded?.externalUrl && isSafeUrl(encoded.externalUrl)) {
                targetUrl = encoded.externalUrl;
            }
        }

        const item = document.createElement('div');
        item.className = "flex flex-col items-center space-y-1 bg-gray-900/60 p-2.5 rounded-xl border border-gray-700 shrink-0 w-28 text-center cursor-pointer hover:border-purple-500 transition relative";

        item.onclick = () => {
            window.open(targetUrl, '_blank', 'noopener,noreferrer');
        };

        const avatarSrc = isSafeUrl(authorData.picture) ? escapeHtml(authorData.picture) : '';

        item.innerHTML = `
            <div class="relative">
                ${avatarSrc ? `<img src="${avatarSrc}" class="w-10 h-10 rounded-full object-cover border-2 border-purple-400" alt="Avatar">` : ''}
                <span class="absolute -bottom-1 -right-1 bg-purple-600 text-white text-[9px] px-1 rounded-full border border-gray-900 font-semibold" title="Mutual Follow">
                    🤝
                </span>
            </div>
            <span class="text-[11px] font-bold text-white truncate w-full">${escapeHtml(authorData.name || 'Anonymous')}</span>
            <span class="text-[10px] text-purple-300 truncate w-full italic">"${escapeHtml(statusText)}"</span>
            <div class="text-[11px] bg-gray-800/80 px-1.5 py-0.5 rounded-md border border-gray-700/50 min-h-[20px] flex items-center justify-center w-full">
                ${recentEmojis ? recentEmojis : '<span class="text-[9px] text-gray-500 italic">No reactions</span>'}
            </div>
        `;

        container.appendChild(item);
    });
}

// ==========================================                                                                                                                                                                                                             
// 5. THREAD COMMENTS AGGREGATOR (KIND 1111)                                                                                                                                                                                                              
// ==========================================                                                                                                                                                                                                             

export async function loadCommentsData() {
    if (!Array.isArray(state.mutualPubkeys) || state.mutualPubkeys.length === 0) return;

    const targetRelays = typeof getTargetRelays === 'function' ? getTargetRelays() : state.queryRelays;
    const eightHoursAgo = Math.floor(Date.now() / 1000) - (8 * 60 * 60);
    const commentsContainer = document.getElementById('commentsPostsList');
    if (commentsContainer) {
        commentsContainer.innerHTML = `<p class="text-xs text-purple-300 italic p-4 text-center">Fetching thread discussions & mutual interactions...</p>`;
    }

    const mutualSet = new Set(state.mutualPubkeys.map(pk => pk.toLowerCase()));
    const targetPk = state.targetPubkey?.toLowerCase();

    try {
        const [mutualComments, repliedComments] = await Promise.all([
            pool.querySync(targetRelays, { authors: state.mutualPubkeys, kinds: [1111], since: eightHoursAgo, limit: 60 }),
            pool.querySync(targetRelays, { '#p': state.mutualPubkeys, kinds: [1111], since: eightHoursAgo, limit: 60 })
        ]);

        const uniqueEventsMap = new Map();
        [...mutualComments, ...repliedComments].forEach(ev => {
            if (ev?.id && (ev.kind === 1 || ev.kind === 1111)) {
                uniqueEventsMap.set(ev.id, ev);
            }
        });

        // Filtra subito gli eventi rilevanti così il badge corrisponde ai commenti mostrati
        const relevantComments = Array.from(uniqueEventsMap.values())
            .filter(ev => {
                const authorPk = ev.pubkey?.toLowerCase();
                if (!authorPk) return false;
                const isAuthorMutual = mutualSet.has(authorPk);
                const mentionsMutual = (ev.tags || []).some(
                    t => t[0] === 'p' && t[1] && (mutualSet.has(t[1].toLowerCase()) || t[1].toLowerCase() === targetPk)
                );
                return isAuthorMutual || mentionsMutual;
            })
            .sort((a, b) => a.created_at - b.created_at);

        const badgeEl = document.getElementById('tabCommentsBadge');
        if (badgeEl) badgeEl.innerText = relevantComments.length;

        if (relevantComments.length === 0) {
            if (commentsContainer) {
                commentsContainer.innerHTML = `<p class="text-xs text-gray-500 italic p-4 text-center">No thread comments found in the last 8 hours.</p>`;
            }
            return;
        }

        const referencedEventIds = new Set();
        const unknownAuthors = new Set();
        const threadsMap = new Map();

        relevantComments.forEach(ev => {
            const rootTag = (ev.tags || []).find(t => (t[0] === 'E' || t[0] === 'e') && t[1]);
            const threadRootId = rootTag ? rootTag[1].toLowerCase() : 'standalone';

            if (rootTag && /^[0-9a-fA-F]{64}$/.test(rootTag[1])) {
                referencedEventIds.add(rootTag[1].toLowerCase());
            }

            const authorPk = ev.pubkey.toLowerCase();
            if (!state.firstDegreeData.has(authorPk)) {
                unknownAuthors.add(authorPk);
            }

            if (!threadsMap.has(threadRootId)) threadsMap.set(threadRootId, []);
            threadsMap.get(threadRootId).push(ev);
        });

        const parentEventsMap = new Map();
        if (referencedEventIds.size > 0) {
            const fetchedParents = await pool.querySync(targetRelays, { ids: Array.from(referencedEventIds) });
            fetchedParents.forEach(pe => {
                if (pe?.id && (pe.kind === 1 || pe.kind === 1111)) {
                    parentEventsMap.set(pe.id.toLowerCase(), pe);
                    const peAuthor = pe.pubkey?.toLowerCase();
                    if (peAuthor && !state.firstDegreeData.has(peAuthor)) {
                        unknownAuthors.add(peAuthor);
                    }
                }
            });
        }

        const extraProfilesMap = new Map();
        if (unknownAuthors.size > 0) {
            const extraProfiles = await pool.querySync(targetRelays, { authors: Array.from(unknownAuthors), kinds: [0] });
            extraProfiles.forEach(profEv => {
                const pk = profEv.pubkey?.toLowerCase();
                if (!pk) return;
                const prev = extraProfilesMap.get(pk);
                if (!prev || (profEv.created_at ?? 0) > (prev._created_at ?? 0)) {
                    try {
                        const parsed = JSON.parse(profEv.content);
                        parsed._created_at = profEv.created_at ?? 0;
                        extraProfilesMap.set(pk, parsed);
                    } catch (_) {}
                }
            });
        }

        const getAuthorInfo = (pubkey) => {
            const pk = pubkey?.toLowerCase() || '';
            if (state.firstDegreeData.has(pk)) return state.firstDegreeData.get(pk);
            const prof = extraProfilesMap.get(pk) || {};
            let fallbackName = 'Unknown';
            if (/^[0-9a-f]{64}$/.test(pk)) {
                try {
                    fallbackName = `${nip19.npubEncode(pk).substring(0, 10)}...`;
                } catch (_) {
                    fallbackName = `${pk.substring(0, 10)}...`;
                }
            }
            return {
                name: prof.name || prof.display_name || fallbackName,
                picture: getAvatarUrl(prof.picture, pk),
                isMutual: false
            };
        };

        if (commentsContainer) commentsContainer.innerHTML = '';

        threadsMap.forEach((comments, rootId) => {
            const rootEvent = parentEventsMap.get(rootId);
            const threadCard = document.createElement('div');
            threadCard.className = "bg-gray-800 border border-gray-700 rounded-2xl p-5 shadow-xl space-y-4";

            let threadHeaderHtml = '';
            if (rootEvent) {
                const rootAuthor = getAuthorInfo(rootEvent.pubkey);
                const rootName = escapeHtml(rootAuthor.name);
                const rootContent = parseNip27Mentions(escapeHtml(rootEvent.content || ''));
                const rootActions = typeof renderEventActionButtons === 'function' ? renderEventActionButtons(rootEvent) : '';

                threadHeaderHtml = `
                    <div class="p-3.5 rounded-xl bg-gray-900/90 border-l-2 border-purple-500 border border-gray-700/80 space-y-2">
                        <div class="flex items-center justify-between flex-wrap gap-2">
                            <div class="flex items-center space-x-2">
                                <span class="text-[10px] bg-purple-950 text-purple-300 px-1.5 py-0.5 rounded font-mono">Root Thread</span>
                                <span class="text-xs font-bold text-purple-300">@${rootName}</span>
                            </div>
                            ${rootActions}
                        </div>
                        <p class="text-xs text-gray-200 line-clamp-3 whitespace-pre-wrap">${rootContent}</p>
                    </div>
                `;
            } else {
                let fallbackUrl = '#';
                if (rootId !== 'standalone' && /^[0-9a-f]{64}$/.test(rootId)) {
                    try {
                        const nevent = nip19.neventEncode({ id: rootId });
                        fallbackUrl = `../note.html?nevent=${nevent}`;
                    } catch (_) {
                        fallbackUrl = `../note.html?id=${rootId}`;
                    }
                }
                threadHeaderHtml = `
                    <div class="px-3 py-2 rounded-xl bg-gray-900/50 border border-gray-800 text-[11px] text-gray-400 flex justify-between items-center">
                        <span>Thread Root: ${rootId === 'standalone' ? 'General Discussion' : `${escapeHtml(rootId.substring(0, 14))}...`}</span>
                        ${fallbackUrl !== '#' ? `<a href="${fallbackUrl}" target="_blank" rel="noopener noreferrer" class="text-purple-400 hover:underline">↗ Apri nota</a>` : ''}
                    </div>
                `;
            }

            let commentsHtml = '';
            comments.forEach(ev => {
                const authorPk = ev.pubkey.toLowerCase();
                const isAuthorMutual = mutualSet.has(authorPk);
                const authorData = getAuthorInfo(authorPk);
                const dateStr = new Date(ev.created_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                const clientBadge = typeof getClientBadge === 'function' ? getClientBadge(ev.tags || []) : '';
                const commentBody = parseNip27Mentions(escapeHtml(ev.content || ''));
                const actionButtons = typeof renderEventActionButtons === 'function' ? renderEventActionButtons(ev) : '';

                const roleBadge = !isAuthorMutual
                    ? `<span class="text-[9px] bg-blue-950 text-blue-300 border border-blue-800 px-1.5 py-0.5 rounded">Author / Reply</span>`
                    : `<span class="text-[9px] bg-amber-950 text-amber-300 border border-amber-800 px-1.5 py-0.5 rounded">Mutual</span>`;

                commentsHtml += `
                    <div class="pl-4 border-l-2 border-gray-700 space-y-2 py-1">
                        <div class="flex items-center justify-between flex-wrap gap-2">
                            <div class="flex items-center space-x-2.5">
                                <img src="${escapeHtml(authorData.picture || '')}" class="w-7 h-7 rounded-full object-cover shrink-0" alt="Avatar">
                                <div>
                                    <h4 class="text-xs font-bold text-white">${escapeHtml(authorData.name)}</h4>
                                    <span class="text-[10px] text-gray-400">${dateStr} • Conversation</span>
                                </div>
                            </div>
                            <div class="flex items-center space-x-2">
                                ${clientBadge}
                                ${roleBadge}
                                ${actionButtons}
                            </div>
                        </div>
                        <div class="text-sm text-gray-200 whitespace-pre-wrap leading-relaxed pl-9">${commentBody}</div>
                    </div>
                `;
            });

            if (commentsHtml !== '') {
                threadCard.innerHTML = `
                    ${threadHeaderHtml}
                    <div class="space-y-4 pt-2">
                        <h5 class="text-xs font-bold text-gray-400 uppercase tracking-wider px-1">Thread Replies</h5>
                        ${commentsHtml}
                    </div>
                `;
                if (commentsContainer) commentsContainer.appendChild(threadCard);
            }
        });
    } catch (err) {
        console.error("Error loading comments thread:", err);
        if (commentsContainer) {
            commentsContainer.innerHTML = `<p class="text-xs text-rose-400 p-4 text-center">Failed to load threaded comments from relays.</p>`;
        }
    }
}

// ==========================================                                                                                                                                                                                                             
// 6. METRICHE, BLOCCHI FOLLOW & EXPORT                                                                                                                                                                                                                   
// ==========================================                                                                                                                                                                                                             
                                                                                                                                                                                                                                                          
export function recalculateMetrics() {
    let activeCount = 0;
    let mutualCount = 0;

    state.firstDegreeData.forEach((data) => {
        if (!data.excluded) {
            activeCount++;
            if (data.followsTarget) mutualCount++;
        }
    });

    const activeEl = document.getElementById('activeFollowsCount');
    const mutualEl = document.getElementById('mutualCount');
    const targetStatusEl = document.getElementById('targetStatus');

    if (activeEl) activeEl.innerText = activeCount;
    if (mutualEl) mutualEl.innerText = mutualCount;
    if (targetStatusEl) {
        targetStatusEl.innerText = `GM Stream Ready • ${state.mutualPubkeys.length} Mutuals active`;
    }
}

export function renderCategorizedLists() {
    const buckets = {
        gt1000: { container: 'listGt1000', countEl: 'countGt1000', items: [] },
        '500to1000': { container: 'list500to1000', countEl: 'count500to1000', items: [] },
        lt500: { container: 'listLt500', countEl: 'countLt500', items: [] },
        notfound: { container: 'listNotFound', countEl: 'countNotFound', items: [] }
    };

    state.firstDegreeData.forEach((data) => {
        if (buckets[data.category]) buckets[data.category].items.push(data);
    });

    Object.keys(buckets).forEach(catKey => {
        const bucket = buckets[catKey];
        const container = document.getElementById(bucket.container);
        const countEl = document.getElementById(bucket.countEl);
        if (countEl) countEl.innerText = bucket.items.length;
        if (!container) return;

        container.innerHTML = '';

        if (bucket.items.length === 0) {
            container.innerHTML = `<p class="text-xs text-gray-500 italic p-2">None in this category.</p>`;
            return;
        }

        bucket.items.sort((a, b) => b.size - a.size);

        bucket.items.forEach(item => {
            const row = document.createElement('div');
            row.className = `flex items-center justify-between p-2 rounded-xl border transition ${item.excluded ? 'bg-gray-900/40 border-gray-800 opacity-50' : 'bg-gray-900/80 border-gray-700'}`;

            const extraBadge = item.followsTarget
                ? `<span class="text-[9px] bg-emerald-950 text-emerald-300 border border-emerald-800 px-1.5 py-0.5 rounded ml-1">Mutual</span>`
                : '';

            row.innerHTML = `
                <div class="flex items-center space-x-2.5 min-w-0">
                    <img src="${escapeHtml(item.picture || '')}" class="w-8 h-8 rounded-full object-cover shrink-0" alt="Avatar">
                    <div class="min-w-0">
                        <div class="flex items-center">
                            <p class="text-xs text-white truncate font-medium">${escapeHtml(item.name)}</p>
                            ${extraBadge}
                        </div>
                        <span class="text-[10px] text-purple-300">${item.size} follows</span>
                    </div>
                </div>
                <button data-pk="${escapeHtml(item.pubkey)}" class="toggle-exclude-btn px-2.5 py-1 text-[10px] font-semibold rounded-lg transition cursor-pointer ${item.excluded ? 'bg-purple-900 text-purple-200' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'}">
                    ${item.excluded ? 'Include' : 'Exclude'}
                </button>
            `;
            container.appendChild(row);
        });
    });

    document.querySelectorAll('.toggle-exclude-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const pk = e.currentTarget.dataset.pk;
            const item = state.firstDegreeData.get(pk);
            if (item) {
                item.excluded = !item.excluded;
                updateMutualPool();
                renderCategorizedLists();
                recalculateMetrics();
                if (typeof renderRelaysList === 'function') renderRelaysList();
            }
        });
    });
}

export function downloadFile(content, filename, contentType) {
    const blob = new Blob([content], { type: contentType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 100);
}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       
                                                                                                                                                                                                                                                          
// ==========================================                                                                                                                                                                                                             
// 7. EVENT LISTENERS & GESTIONE RELAY                                                                                                                                                                                                                    
// ==========================================                                                                                                                                                                                                             
                                                                                                                                                                                                                                                          
const tabs = {
    feed: { btn: 'tabFeedBtn', content: 'contentFeed' },
    comments: { btn: 'tabCommentsBtn', content: 'contentComments' },
    blocks: { btn: 'tabBlocksBtn', content: 'contentBlocks' }
};

function activateTab(tabKey) {
    if (!tabs[tabKey]) return;

    Object.keys(tabs).forEach(k => {
        const b = document.getElementById(tabs[k].btn);
        const c = document.getElementById(tabs[k].content);
        if (b) {
            b.className = "pb-3 text-sm font-medium text-gray-400 hover:text-gray-200 border-b-2 border-transparent transition cursor-pointer";
        }
        if (c) {
            c.classList.add('hidden');
        }
    });

    const activeBtn = document.getElementById(tabs[tabKey].btn);
    const activeContent = document.getElementById(tabs[tabKey].content);
    if (activeBtn) {
        activeBtn.className = "pb-3 text-sm font-bold text-purple-400 border-b-2 border-purple-400 transition cursor-pointer";
    }
    if (activeContent) {
        activeContent.classList.remove('hidden');
    }
}

Object.keys(tabs).forEach(tabKey => {
    const btnEl = document.getElementById(tabs[tabKey].btn);
    if (btnEl) {
        btnEl.addEventListener('click', () => activateTab(tabKey));
    }
});

// Attiva il tab 'feed' di default all'avvio
activateTab('feed');

document.getElementById('widgetOverlay')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget && typeof window.closeJsonWidget === 'function') {
        window.closeJsonWidget();
    }
});

document.getElementById('refreshFeedBtn')?.addEventListener('click', () => {
    if (typeof loadMorningData === 'function') loadMorningData();
});

document.getElementById('refreshCommentsBtn')?.addEventListener('click', () => {
    if (typeof loadCommentsData === 'function') loadCommentsData();
});

document.getElementById('exportJsonBtn')?.addEventListener('click', () => {
    const activeData = [];
    state.firstDegreeData.forEach((data) => {
        if (!data.excluded) {
            activeData.push({
                pubkey: data.pubkey,
                npub: data.npub,
                name: data.name,
                size: data.size,
                followsTarget: data.followsTarget
            });
        }
    });

    if (activeData.length === 0) {
        alert("No active WoT follows to export.");
        return;
    }

    downloadFile(JSON.stringify(activeData, null, 2), 'active_wot_follows.json', 'application/json');
});

document.getElementById('exportHexBtn')?.addEventListener('click', () => {
    const unique2ndDeg = new Set();
    state.firstDegreeData.forEach((data) => {
        if (!data.excluded && data.followList) {
            data.followList.forEach(pk => {
                if (!state.directFollowingSet.has(pk)) unique2ndDeg.add(pk);
            });
        }
    });

    if (unique2ndDeg.size === 0) {
        alert("No unique 2nd-degree hex pubkeys to export.");
        return;
    }

    downloadFile(Array.from(unique2ndDeg).join('\n'), 'unique_2nd_degree_hex.txt', 'text/plain');
});

initParams();
document.getElementById('startBtn')?.addEventListener('click', runSocialAnalysis);                                                                                                                                                                                                                                                          


// ==========================================                                                                                                                                                                                                             
// GESTIONE DINAMICA RELAY (AGGIUNTA/RIMOZIONE)                                                                                                                                                                                                           
// ==========================================                                                                                                                                                                                                             
                                                                                                                                                                                                                                                          
export function initRelayManagement() {
    const savedRelays = localStorage.getItem('wot_custom_relays');
    if (savedRelays) {
        try {
            const parsed = JSON.parse(savedRelays);
            if (Array.isArray(parsed) && parsed.length > 0) {
                const normalizedSaved = parsed
                    .map(r => (typeof normalizeRelayUrl === 'function' ? normalizeRelayUrl(String(r).trim()) : String(r).trim()))
                    .filter(r => r && r.startsWith('wss://'));

                const base = INITIAL_RELAYS.map(r =>
                    typeof normalizeRelayUrl === 'function' ? normalizeRelayUrl(r) : r
                );
                state.queryRelays = Array.from(new Set([...base, ...normalizedSaved]));
            }
        } catch (e) {
            console.error("Errore nel parsing dei relay salvati", e);
        }
    }

    renderRelaysList();

    const addBtn = document.getElementById('addRelayBtn');
    const inputEl = document.getElementById('newRelayInput');

    if (addBtn && inputEl) {
        addBtn.addEventListener('click', () => {
            const rawVal = inputEl.value.trim();
            if (!rawVal) return;

            const normalizedVal = typeof normalizeRelayUrl === 'function'
                ? normalizeRelayUrl(rawVal)
                : rawVal;

            if (!normalizedVal.startsWith('wss://')) {
                alert("Il relay deve iniziare obbligatoriamente con wss:// (ws:// non è consentito)");
                return;
            }

            try {
                new URL(normalizedVal);
            } catch (_) {
                alert("URL del relay non valido.");
                return;
            }

            const currentNormalized = state.queryRelays.map(r =>
                typeof normalizeRelayUrl === 'function' ? normalizeRelayUrl(r) : r
            );

            if (currentNormalized.includes(normalizedVal)) {
                alert("Questo relay è già presente nella lista.");
                return;
            }

            if (state.queryRelays.length >= 50) {
                alert("Hai raggiunto il limite massimo di 50 relay attivi.");
                return;
            }

            state.queryRelays.push(normalizedVal);
            saveCustomRelays();
            inputEl.value = '';
            renderRelaysList();
        });

        inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                addBtn.click();
            }
        });
    }
}

export function renderRelaysList() {
    const listEl = document.getElementById('relaysList');
    const countEl = document.getElementById('relayCount');
    if (!listEl || !countEl) return;

    const normalizedDefaults = INITIAL_RELAYS.map(r =>
        typeof normalizeRelayUrl === 'function' ? normalizeRelayUrl(r) : r
    );

    const uniqueRelays = Array.from(new Set(
        state.queryRelays.map(r => (typeof normalizeRelayUrl === 'function' ? normalizeRelayUrl(r) : r))
    ));
    state.queryRelays = uniqueRelays;

    countEl.textContent = `${state.queryRelays.length} active`;

    listEl.innerHTML = state.queryRelays.map((cleanRelay) => {
        const isDefault = normalizedDefaults.includes(cleanRelay);

        return `
            <div class="flex items-center justify-between bg-gray-900/60 px-3 py-2 rounded-xl border border-gray-700/50 text-xs">
                <span class="text-gray-300 truncate font-mono" title="${escapeHtml(cleanRelay)}">${escapeHtml(cleanRelay)}</span>
                <div class="flex items-center space-x-2 shrink-0">
                    <span class="inline-block w-2 h-2 rounded-full bg-emerald-400" title="Active"></span>
                    ${!isDefault ? `
                        <button type="button" data-relay="${escapeHtml(cleanRelay)}" class="remove-relay-btn text-red-400 hover:text-red-300 font-semibold px-2 py-1 rounded bg-red-950/40 cursor-pointer">
                            Remove
                        </button>
                    ` : `
                        <span class="text-[10px] text-gray-500 italic px-2">Default</span>
                    `}
                </div>
            </div>
        `;
    }).join('');

    listEl.querySelectorAll('.remove-relay-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const relayUrl = e.currentTarget.dataset.relay;
            if (relayUrl) window.removeCustomRelay(relayUrl);
        });
    });
}

window.removeCustomRelay = function(relayOrIndex) {
    const normalizedDefaults = INITIAL_RELAYS.map(r =>
        typeof normalizeRelayUrl === 'function' ? normalizeRelayUrl(r) : r
    );

    const targetRelay = typeof relayOrIndex === 'number'
        ? state.queryRelays[relayOrIndex]
        : (typeof normalizeRelayUrl === 'function' ? normalizeRelayUrl(relayOrIndex) : relayOrIndex);

    if (!targetRelay || normalizedDefaults.includes(targetRelay)) return;

    state.queryRelays = state.queryRelays.filter(r => r !== targetRelay);
    saveCustomRelays();
    renderRelaysList();
};

function saveCustomRelays() {
    const normalizedDefaults = INITIAL_RELAYS.map(r =>
        typeof normalizeRelayUrl === 'function' ? normalizeRelayUrl(r) : r
    );
    const customRelays = state.queryRelays.filter(r => !normalizedDefaults.includes(r));
    localStorage.setItem('wot_custom_relays', JSON.stringify(customRelays));
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initRelayManagement);
} else {
    initRelayManagement();
}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                