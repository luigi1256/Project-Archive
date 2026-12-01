// ==========================================
// BAITA STREAM - Social Comments & Queue Manager
// ==========================================

function isStreamPlatformUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return (
    url.includes('youtube.com') ||
    url.includes('youtu.be') ||
    url.includes('soundcloud.com') ||
    url.includes('twitch.tv') ||
    url.includes('spotify.com')
  );
}

function getStreamEmbedUrl(url) {
  if (!url) return '';
  if (url.includes('youtube.com/watch?v=')) {
    const videoId = new URL(url).searchParams.get('v');
    return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&enablejsapi=1&playsinline=1`;
  }
  if (url.includes('youtu.be/')) {
    const videoId = url.split('youtu.be/')[1].split('?')[0];
    return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&enablejsapi=1&playsinline=1`;
  }
  if (url.includes('youtube.com/embed/')) {
    let cleanUrl = url.replace('youtube.com', 'youtube-nocookie.com');
    return cleanUrl + (cleanUrl.includes('?') ? '&' : '?') + 'autoplay=1&enablejsapi=1';
  }
  if (url.includes('soundcloud.com')) {
    return `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&auto_play=true`;
  }
  return url;
}


function getBaitaQueue() {
  try {
    return JSON.parse(localStorage.getItem('baita_stream_queue')) || [];
  } catch (e) {
    return [];
  }
}

function saveBaitaQueue(queue) {
  localStorage.setItem('baita_stream_queue', JSON.stringify(queue));
}

document.addEventListener("DOMContentLoaded", () => {

  if (typeof window.loadIntoIpod === 'function') {
    const originalLoadIntoIpod = window.loadIntoIpod;

    window.loadIntoIpod = function(url, type, label = '') {
      const container = document.querySelector('.ipod-container');
      const screen = document.querySelector('.ipod-screen');
      const screenContent = document.getElementById('ipodScreenContent');
      const titleEl = document.getElementById('ipodTitle');
      const subtitleEl = document.getElementById('ipodSubtitle');
      const statusEl = document.getElementById('ipodStatus');
      const centerBtn = document.getElementById('ipodCenterBtn');
      const progressArea = document.querySelector('.ipod-progress-area');

      if (isStreamPlatformUrl(url) || type === 'stream') {
      
        const audioPlayer = document.getElementById('ipodAudioPlayer');
        let videoPlayer = document.getElementById('ipodPodVideoPlayer');
        if (audioPlayer) { audioPlayer.pause(); audioPlayer.src = ""; }
        if (videoPlayer) { videoPlayer.pause(); videoPlayer.remove(); }
        if (container) container.classList.add('baita-pad-mode');
        if (screen) screen.classList.add('baita-pad-screen');

        if (progressArea) progressArea.style.display = 'none';
        if (statusEl) statusEl.innerText = "SOCIAL STREAM";
        if (centerBtn) centerBtn.innerText = "PLAYING";

        const mediaLabel = label || url.split('/').pop() || "Stream media";
        if (titleEl) titleEl.innerText = mediaLabel;
        if (subtitleEl) subtitleEl.innerText = "BAITA PAD - CHAT & QUEUE";

        let embedUrl = getStreamEmbedUrl(url);
        const storageKeyComments = `baita_comments_${btoa(url).replace(/=/g, '')}`;
        
        
        let comments = [];
        try {
          comments = JSON.parse(localStorage.getItem(storageKeyComments)) || [];
        } catch(e) {
          comments = [];
        }

       
        let queue = getBaitaQueue();
        if (!queue.some(item => item.url === url)) {
          queue.unshift({ url, label: mediaLabel });
          saveBaitaQueue(queue);
        }

        if (screenContent) {
          screenContent.innerHTML = `
            <div style="width: 100%; height: 100%; min-height: 330px; background: #050e0a; border-radius: 6px; display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; padding: 4px;">
              
              <!-- Selettore modalità interna (Video vs Queue) -->
              <div style="display: flex; gap: 4px; font-size: 9px;">
                <button id="tabBtnPlayer" onclick="switchBaitaTab('player')" style="flex: 1; background: #065f46; color: #fff; border: none; border-radius: 3px; padding: 3px; cursor: pointer; font-family: monospace;">📺 Stream & Chat</button>
                <button id="tabBtnQueue" onclick="switchBaitaTab('queue')" style="flex: 1; background: #0b1d13; color: #a7f3d0; border: 1px solid #065f46; border-radius: 3px; padding: 3px; cursor: pointer; font-family: monospace;">📜 Queue (${queue.length})</button>
              </div>

              <!-- VIEW 1: STREAM & COMMENTI SOCIAL -->
              <div id="baitaViewPlayer" style="display: flex; flex-direction: column; gap: 6px; flex: 1; overflow: hidden;">
                <!-- Video Player 16:9 -->
                <div style="width: 100%; height: 160px; background: #000; border-radius: 4px; overflow: hidden; flex-shrink: 0;">
                  <iframe src="${embedUrl}" style="width: 100%; height: 100%; border: none;" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>
                </div>

                <!-- Box Commenti Multipli Stile Social -->
                <div style="flex: 1; display: flex; flex-direction: column; gap: 4px; background: #0b1d13; border: 1px solid var(--baita-card-border, #065f46); border-radius: 4px; padding: 6px; overflow: hidden;">
                  <div style="font-size: 9px; color: var(--baita-accent-green, #10b981); display: flex; justify-content: space-between;">
                    <span>💬 FEED COMMENTI SOCIAL</span>
                    <span id="commentCount">${comments.length} messagges</span>
                  </div>

                  <div id="socialCommentsList" style="flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; max-height: 95px; padding-right: 2px;">
                  
                  </div>

                  <div style="display: flex; gap: 4px; margin-top: 2px;">
                    <input type="text" id="socialCommentInput" placeholder="Add a comment or note..." style="flex: 1; background: #04100c; color: #d1fae5; border: 1px solid #065f46; border-radius: 3px; padding: 4px; font-family: monospace; font-size: 10px; outline: none;" />
                    <button id="postCommentBtn" style="background: #065f46; color: #fff; border: none; border-radius: 3px; padding: 4px 8px; font-size: 9px; cursor: pointer; font-family: monospace;">Send</button>
                  </div>
                </div>
              </div>

              <div id="baitaViewQueue" style="display: none; flex-direction: column; gap: 4px; flex: 1; overflow-y: auto; padding: 2px;">
                <div style="font-size: 9px; color: var(--baita-accent-green, #10b981); display: flex; justify-content: space-between; align-items: center; margin-bottom: 2px;">
                  <span>🎵 CODA DI RIPRODUZIONE (${queue.length})</span>
                  <button onclick="clearBaitaQueue()" style="background: transparent; border: none; color: #f87171; font-size: 8px; cursor: pointer; font-family: monospace;">Empty</button>
                </div>
                <div id="baitaQueueList" style="display: flex; flex-direction: column; gap: 3px;">
                  
                </div>
              </div>

            </div>
          `;

          window.switchBaitaTab = function(tab) {
            const pView = document.getElementById('baitaViewPlayer');
            const qView = document.getElementById('baitaViewQueue');
            const pBtn = document.getElementById('tabBtnPlayer');
            const qBtn = document.getElementById('tabBtnQueue');

            if (tab === 'player') {
              pView.style.display = 'flex';
              qView.style.display = 'none';
              pBtn.style.background = '#065f46';
              pBtn.style.color = '#fff';
              qBtn.style.background = '#0b1d13';
              qBtn.style.color = '#a7f3d0';
            } else {
              pView.style.display = 'none';
              qView.style.display = 'flex';
              qBtn.style.background = '#065f46';
              qBtn.style.color = '#fff';
              pBtn.style.background = '#0b1d13';
              pBtn.style.color = '#a7f3d0';
              renderQueueList();
            }
          };

          const commentsContainer = document.getElementById('socialCommentsList');
          const commentInput = document.getElementById('socialCommentInput');
          const postBtn = document.getElementById('postCommentBtn');
          const countSpan = document.getElementById('commentCount');

          function renderComments() {
            if (!comments.length) {
              commentsContainer.innerHTML = `<div style="font-size: 9px; color: #065f46; text-align: center; padding: 8px;">No comment. Write the first!</div>`;
              countSpan.innerText = `0 messaggi`;
              return;
            }
            countSpan.innerText = `${comments.length} messaggi`;
            commentsContainer.innerHTML = comments.map(c => `
              <div style="background: rgba(4, 47, 27, 0.4); border: 1px solid rgba(6, 95, 70, 0.3); border-radius: 3px; padding: 3px 6px; display: flex; flex-direction: column; gap: 1px;">
                <div style="display: flex; justify-content: space-between; font-size: 8px; color: #34d399; opacity: 0.8;">
                  <span>${c.timeStr}</span>
                  <span onclick="deleteBaitaComment(${c.id})" style="cursor: pointer; color: #f87171;" title="Delete">✕</span>
                </div>
                <div style="color: #e2e8f0; font-size: 9px; word-break: break-all;">${escapeHtml(c.text)}</div>
              </div>
            `).join('');
            commentsContainer.scrollTop = commentsContainer.scrollHeight;
          }

          renderComments();

          window.deleteBaitaComment = function(id) {
            comments = comments.filter(c => c.id !== id);
            localStorage.setItem(storageKeyComments, JSON.stringify(comments));
            renderComments();
          };

          const handlePostComment = () => {
            const text = commentInput.value.trim();
            if (!text) return;

            const now = new Date();
            const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

            comments.push({
              id: Date.now(),
              timeStr: timeStr,
              text: text
            });

            localStorage.setItem(storageKeyComments, JSON.stringify(comments));
            commentInput.value = '';
            renderComments();
          };

          postBtn.onclick = handlePostComment;
          commentInput.onkeydown = (e) => { if (e.key === 'Enter') handlePostComment(); };

          function renderQueueList() {
            const qListContainer = document.getElementById('baitaQueueList');
            let currentQueue = getBaitaQueue();
            if (!currentQueue.length) {
              qListContainer.innerHTML = `<div style="font-size: 9px; color: #065f46; text-align: center; padding: 15px;">The queue is empty.</div>`;
              return;
            }

            qListContainer.innerHTML = currentQueue.map((item, idx) => `
              <div style="background: rgba(4, 47, 27, 0.5); border: 1px solid rgba(6, 95, 70, 0.4); border-radius: 3px; padding: 4px 6px; display: flex; justify-content: space-between; align-items: center; gap: 4px;">
                <span onclick="loadIntoIpod('${item.url}', 'stream', '${item.label.replace(/'/g, "\\'")}')" style="font-size: 9px; color: #a7f3d0; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;" title="${item.url}">
                  ${idx + 1}. ${escapeHtml(item.label)}
                </span>
                <button onclick="removeFromBaitaQueue('${item.url}')" style="background: transparent; border: none; color: #f87171; font-size: 9px; cursor: pointer;" title="Remove from queue">✕</button>
              </div>
            `).join('');
          }

          window.removeFromBaitaQueue = function(targetUrl) {
            let currentQueue = getBaitaQueue();
            currentQueue = currentQueue.filter(i => i.url !== targetUrl);
            saveBaitaQueue(currentQueue);
            renderQueueList();
            const qBtnEl = document.getElementById('tabBtnQueue');
            if (qBtnEl) qBtnEl.innerText = `📜 Queue (${currentQueue.length})`;
          };

          window.clearBaitaQueue = function() {
            saveBaitaQueue([]);
            renderQueueList();
            const qBtnEl = document.getElementById('tabBtnQueue');
            if (qBtnEl) qBtnEl.innerText = `📜 Queue (0)`;
          };
        }
       
        return; 
      }

      if (container) container.classList.remove('baita-pad-mode');
      if (screen) screen.classList.remove('baita-pad-screen');

      originalLoadIntoIpod(url, type, label);
    };
  }

  function escapeHtml(text) {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  setTimeout(() => {
    if (typeof window.renderIpodPlaylist === 'function') {
      const originalRenderPlaylist = window.renderIpodPlaylist;
      window.renderIpodPlaylist = function(filterType = null) {
        originalRenderPlaylist(filterType);

        let mediaShelf = JSON.parse(localStorage.getItem("nostr_shelf")) || {};
        let streamKeys = Object.keys(mediaShelf).filter(isStreamPlatformUrl);

        if (filterType && filterType !== 'stream') return;

        const playlistDiv = document.getElementById("books");
        if (!playlistDiv) return;

        streamKeys.forEach((url) => {
          const item = mediaShelf[url];
          const label = (typeof item === 'object' && item.label) ? item.label : url.split('/').pop();
          let typeIcon = "📺";

          const div = document.createElement("div");
          div.className = "book flex justify-between items-center group py-1 px-1.5 rounded hover:bg-emerald-950/30 transition-colors";

          const span = document.createElement("span");
          span.className = "truncate flex-1 cursor-pointer pr-2 font-mono text-xs flex items-center gap-1.5 text-emerald-300/90 hover:text-emerald-200 transition-colors";
          span.innerHTML = `<span class="opacity-80">${typeIcon}</span> <span class="truncate">${label}</span>`;
          span.title = `${url} (stream)`;
          
          span.onclick = () => {
            loadIntoIpod(url, 'stream', label);
          };

          const btn = document.createElement("button");
          btn.className = "text-emerald-500/60 hover:text-red-400 font-mono text-xs px-1.5 py-0.5 rounded transition-colors opacity-0 group-hover:opacity-100 cursor-pointer";
          btn.textContent = "✕";
          btn.title = "Remove from Playlist";
          btn.onclick = (e) => {
            e.stopPropagation();
            if (typeof removeIpodMedia === 'function') {
              removeIpodMedia(e, url);
            } else {
              delete mediaShelf[url];
              localStorage.setItem("nostr_shelf", JSON.stringify(mediaShelf));
              renderIpodPlaylist(filterType);
            }
          };

          div.appendChild(span);
          div.appendChild(btn);
          playlistDiv.appendChild(div);
        });
      };

      renderIpodPlaylist();
    }
  }, 100);

});