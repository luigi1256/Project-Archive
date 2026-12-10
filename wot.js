const WOT_FOLLOWS_PREFIX = 'nostr_wot_follows_';
const WOT_MAX_LOCAL_FOLLOWS = 256;
const WOT_MAX_STORED_FOLLOWS = 1000;

export function normalizeHexKey(hexKey) {
    if (!hexKey || typeof hexKey !== 'string') return null;
    return hexKey.trim().toLowerCase();
}

function getStorageForCount(count) {
    return count > WOT_MAX_LOCAL_FOLLOWS ? sessionStorage : localStorage;
}

function getOtherStorageForCount(count) {
    return count > WOT_MAX_LOCAL_FOLLOWS ? localStorage : sessionStorage;
}

export function extractFollowsFromKind3Event(event) {
    if (!event || !Array.isArray(event.tags)) return [];

    const followsSet = new Set();
    for (const tag of event.tags) {
        if (Array.isArray(tag) && tag[0] === 'p' && typeof tag[1] === 'string') {
            const pk = tag[1].trim().toLowerCase();
            if (pk) followsSet.add(pk);
        }
    }
    return Array.from(followsSet);
}

export function saveFollowList(ownerHexKey, followsOrEvent, createdAt = 0) {
    const key = normalizeHexKey(ownerHexKey);
    if (!key || !followsOrEvent) return false;

    let follows = [];
    let eventCreatedAt = Number(createdAt) || 0;

    if (Array.isArray(followsOrEvent)) {
        const set = new Set();
        for (const pk of followsOrEvent) {
            const norm = normalizeHexKey(pk);
            if (norm) set.add(norm);
        }
        follows = Array.from(set);
    } else if (typeof followsOrEvent === 'object') {
        follows = extractFollowsFromKind3Event(followsOrEvent);
        if (typeof followsOrEvent.created_at === 'number') {
            eventCreatedAt = followsOrEvent.created_at;
        }
    } else {
        return false;
    }

    const originalCount = follows.length;
    const truncated = originalCount > WOT_MAX_STORED_FOLLOWS;
    if (truncated) {
        follows = follows.slice(0, WOT_MAX_STORED_FOLLOWS);
    }

    try {
        const existing = getFollowListMeta(key);
        if (existing && existing.createdAt > 0 && eventCreatedAt > 0 && eventCreatedAt < existing.createdAt) {
            return false;
        }

        const storageKey = WOT_FOLLOWS_PREFIX + key;
        const targetStorage = getStorageForCount(follows.length);
        const otherStorage = getOtherStorageForCount(follows.length);

        const payload = {
            owner: key,
            follows,
            totalCount: originalCount,
            truncated,
            storage: follows.length > WOT_MAX_LOCAL_FOLLOWS ? 'session' : 'local',
            createdAt: eventCreatedAt,
            updatedAt: Date.now()
        };

        targetStorage.setItem(storageKey, JSON.stringify(payload));
        try { otherStorage.removeItem(storageKey); } catch (e) {}

        return true;
    } catch (e) {
        if (e && e.name === 'QuotaExceededError') {
            console.warn('Spazio esaurito nello storage durante il salvataggio della follow list.');
        }
        return false;
    }
}

export function getFollowListMeta(ownerHexKey) {
    const key = normalizeHexKey(ownerHexKey);
    if (!key) return null;

    const storageKey = WOT_FOLLOWS_PREFIX + key;
    const storages = [localStorage, sessionStorage];

    for (const store of storages) {
        try {
            const raw = store.getItem(storageKey);
            if (!raw) continue;
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.follows)) {
                return parsed;
            }
        } catch (e) {}
    }

    return null;
}

export function getFollowList(ownerHexKey) {
    const meta = getFollowListMeta(ownerHexKey);
    return meta ? meta.follows : [];
}

export function isFollowing(ownerHexKey, targetHexKey) {
    const target = normalizeHexKey(targetHexKey);
    if (!target) return false;
    const follows = getFollowList(ownerHexKey);
    return follows.includes(target);
}

export function removeFollowList(ownerHexKey) {
    const key = normalizeHexKey(ownerHexKey);
    if (!key) return;
    const storageKey = WOT_FOLLOWS_PREFIX + key;
    for (const store of [localStorage, sessionStorage]) {
        try {
            store.removeItem(storageKey);
        } catch (e) {}
    }
}

export function getFollowerOverlapCount(seedPubkeys, targetHexKey) {
    const target = normalizeHexKey(targetHexKey);
    if (!target || !Array.isArray(seedPubkeys)) return 0;

    let count = 0;
    const seenSeeds = new Set();
    for (const seed of seedPubkeys) {
        const normSeed = normalizeHexKey(seed);
        if (!normSeed || seenSeeds.has(normSeed)) continue;
        seenSeeds.add(normSeed);
        if (isFollowing(normSeed, target)) {
            count++;
        }
    }
    return count;
}