/* ═══════════════════════════════════════════════
   CARD NEWS MAKER - Application Logic
   ═══════════════════════════════════════════════ */

const API_BASE = '';

// State
const state = {
    allNews: { domestic: [], world: [] },
    savedNews: [],
    searchResults: [],
    currentCategory: 'all',
    currentKeyword: '',
    displayCount: 12,
    isLoading: false,
    currentModalNews: null,
};

// DOM Elements
const $searchInput = document.getElementById('search-input');
const $searchBtn = document.getElementById('search-btn');
const $grid = document.getElementById('card-news-grid');
const $loading = document.getElementById('loading-state');
const $empty = document.getElementById('empty-state');
const $resultCount = document.getElementById('result-count');
const $searchKeyword = document.getElementById('search-keyword');
const $statusBar = document.getElementById('status-bar');
const $refreshBtn = document.getElementById('refresh-btn');
const $clearSavedBtn = document.getElementById('clear-saved-btn');
const $loadMoreContainer = document.getElementById('load-more-container');
const $loadMoreBtn = document.getElementById('load-more-btn');
const $modalOverlay = document.getElementById('modal-overlay');
const $modalBackdrop = document.getElementById('modal-backdrop');
const $modalClose = document.getElementById('modal-close');
const $cardNewsFull = document.getElementById('card-news-full');
const $modalSourceLink = document.getElementById('modal-source-link');
const $modalSaveBtn = document.getElementById('modal-save-btn');
const $modalSaveText = document.getElementById('modal-save-text');
const $modalDeleteBtn = document.getElementById('modal-delete-btn');
const $savedCountBadge = document.getElementById('saved-count-badge');
const $networkBanner = document.getElementById('network-banner');
const $networkUrl = document.getElementById('network-url');
const $networkBannerClose = document.getElementById('network-banner-close');

// ═══ Toast Notification ═══
function showToast(message, type = 'success') {
    // Remove existing toast
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    document.body.appendChild(toast);

    requestAnimationFrame(() => {
        toast.classList.add('show');
    });

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 400);
    }, 2500);
}

// ═══ API Calls ═══
async function fetchAllNews() {
    const res = await fetch(`${API_BASE}/api/news`);
    if (!res.ok) throw new Error('Failed to fetch news');
    return res.json();
}

async function searchNews(keyword, category) {
    const params = new URLSearchParams({ keyword });
    if (category && category !== 'all' && category !== 'saved') {
        params.set('category', category);
    }
    const res = await fetch(`${API_BASE}/api/news/search?${params}`);
    if (!res.ok) throw new Error('Search failed');
    return res.json();
}

async function refreshNews() {
    const res = await fetch(`${API_BASE}/api/news/refresh`, { method: 'POST' });
    if (!res.ok) throw new Error('Refresh failed');
    return res.json();
}

async function fetchOGImage(url) {
    try {
        const res = await fetch(`${API_BASE}/api/og-image?url=${encodeURIComponent(url)}`);
        if (!res.ok) return '';
        const data = await res.json();
        return data.imageUrl || '';
    } catch {
        return '';
    }
}

// ═══ Saved News API ═══
async function fetchSavedNews() {
    try {
        const res = await fetch(`${API_BASE}/api/saved`);
        if (!res.ok) throw new Error('Failed to fetch saved news');
        const data = await res.json();
        state.savedNews = data.saved || [];
        updateSavedBadge();
        return state.savedNews;
    } catch (e) {
        console.error('Fetch saved error:', e);
        return [];
    }
}

async function saveNewsItem(newsItem) {
    try {
        const res = await fetch(`${API_BASE}/api/saved`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newsItem)
        });
        const data = await res.json();

        if (res.status === 409) {
            showToast('이미 저장된 뉴스입니다', 'error');
            return false;
        }

        if (!res.ok) throw new Error(data.error || 'Save failed');

        showToast('✅ 뉴스가 저장되었습니다!');
        await fetchSavedNews();
        return true;
    } catch (e) {
        showToast('저장에 실패했습니다', 'error');
        console.error('Save error:', e);
        return false;
    }
}

async function deleteSavedItem(id) {
    try {
        const res = await fetch(`${API_BASE}/api/saved/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Delete failed');

        showToast('🗑️ 뉴스가 삭제되었습니다');
        await fetchSavedNews();

        // If viewing saved tab, refresh the view
        if (state.currentCategory === 'saved') {
            displaySavedNews();
        }
        return true;
    } catch (e) {
        showToast('삭제에 실패했습니다', 'error');
        console.error('Delete error:', e);
        return false;
    }
}

async function clearAllSaved() {
    try {
        const res = await fetch(`${API_BASE}/api/saved`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Clear failed');

        showToast('🗑️ 저장 목록을 비웠습니다');
        await fetchSavedNews();
        if (state.currentCategory === 'saved') {
            displaySavedNews();
        }
    } catch (e) {
        showToast('삭제에 실패했습니다', 'error');
    }
}

// ═══ Network Info ═══
async function loadNetworkInfo() {
    try {
        const res = await fetch(`${API_BASE}/api/network-info`);
        if (!res.ok) return;
        const data = await res.json();

        if (data.urls && data.urls.length > 0) {
            $networkUrl.textContent = data.urls.join('  |  ');
            $networkBanner.style.display = 'block';
        }
    } catch (e) {
        // Network info is optional
    }
}

// ═══ Image URL helper ═══
// Get the best available image URL for a news item
function getImageUrl(news) {
    // 1. Prefer cached local image (never fails)
    if (news.cachedImageUrl) {
        return news.cachedImageUrl;
    }
    // 2. Fallback to proxy
    if (news.imageUrl) {
        if (news.imageUrl.startsWith('data:') || news.imageUrl.startsWith('/')) {
            return news.imageUrl;
        }
        const params = new URLSearchParams({
            url: news.imageUrl,
            title: (news.title || '뉴스').substring(0, 2),
            source: (news.source || '').substring(0, 15),
            category: news.category || '국내'
        });
        return `${API_BASE}/api/proxy-image?${params}`;
    }
    // 3. No image
    return '';
}

function getPlaceholderUrl(news) {
    const params = new URLSearchParams({
        title: (news?.title || '뉴스').substring(0, 2),
        source: (news?.source || '').substring(0, 15),
        category: news?.category || '국내'
    });
    return `${API_BASE}/api/placeholder?${params}`;
}

// ═══ Date formatting ═══
function formatDate(dateStr) {
    try {
        const date = new Date(dateStr);
        if (isNaN(date.getTime())) return '';
        const now = new Date();
        const diff = now - date;
        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        if (minutes < 1) return '방금 전';
        if (minutes < 60) return `${minutes}분 전`;
        if (hours < 24) return `${hours}시간 전`;
        if (days < 7) return `${days}일 전`;

        return date.toLocaleDateString('ko-KR', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
    } catch {
        return '';
    }
}

// ═══ Saved Badge ═══
function updateSavedBadge() {
    const count = state.savedNews.length;
    if (count > 0) {
        $savedCountBadge.textContent = count;
        $savedCountBadge.style.display = 'inline-flex';
    } else {
        $savedCountBadge.style.display = 'none';
    }
}

// Check if a news item is already saved
function isNewsSaved(news) {
    return state.savedNews.some(s => s.title === news.title);
}

// ═══ Render Functions ═══
function showLoading(show) {
    state.isLoading = show;
    $loading.style.display = show ? 'flex' : 'none';
    if (show) {
        $grid.innerHTML = '';
        $empty.style.display = 'none';
        $loadMoreContainer.style.display = 'none';
    }
}

function showEmpty(show) {
    $empty.style.display = show ? 'block' : 'none';
}

function updateStatusBar(count, keyword) {
    if (count > 0 || keyword) {
        $statusBar.style.display = 'flex';
        $resultCount.textContent = `${count}개의 뉴스`;
        $searchKeyword.textContent = keyword ? `"${keyword}"` : '';
    } else {
        $statusBar.style.display = 'none';
    }

    // Show/hide clear button based on saved tab
    const isSaved = state.currentCategory === 'saved';
    $clearSavedBtn.style.display = isSaved && count > 0 ? 'flex' : 'none';
    $refreshBtn.style.display = isSaved ? 'none' : 'flex';
}

function createCardElement(news, index, isSavedView = false) {
    const card = document.createElement('div');
    card.className = 'card-news-item';
    card.style.setProperty('--card-index', index);

    const placeholderUrl = getPlaceholderUrl(news);
    const imgSrc = getImageUrl(news);
    const imageHtml = imgSrc
        ? `<img class="card-news-image" src="${imgSrc}" alt="${escapeHtml(news.title)}" loading="lazy" onerror="this.onerror=null;this.src='${placeholderUrl}'">`
        : `<img class="card-news-image" src="${placeholderUrl}" alt="${escapeHtml(news.title)}" loading="lazy">`;

    const savedBadge = isSavedView && news.savedAt
        ? `<span class="card-news-saved-badge">💾 저장됨</span>`
        : '';

    card.innerHTML = `
    ${savedBadge}
    <span class="card-news-category-badge">${news.category === '국내' ? '🇰🇷 국내' : '🌍 세계'}</span>
    <div class="card-news-header">
      <h2 class="card-news-title">${escapeHtml(news.title)}</h2>
    </div>
    <div class="card-news-image-container">
      ${imageHtml}
    </div>
    <div class="card-news-body">
      <p class="card-news-desc">${escapeHtml(news.description || '자세한 내용은 카드를 클릭하여 확인하세요.')}</p>
    </div>
    <div class="card-news-footer">
      <span class="card-news-source">@${escapeHtml(news.source)}</span>
      <span class="card-news-date">${formatDate(news.pubDate)}</span>
    </div>
  `;

    card.addEventListener('click', () => openModal(news, isSavedView));

    return card;
}

async function loadOGImage(news, card) {
    const imageUrl = await fetchOGImage(news.link);
    if (imageUrl) {
        news.imageUrl = imageUrl;
        const container = card.querySelector('.card-news-image-container');
        if (container) {
            container.innerHTML = `<img class="card-news-image" src="${getProxiedImageUrl(imageUrl)}" alt="${escapeHtml(news.title)}" loading="lazy" onerror="this.parentElement.innerHTML='<div class=\\'card-news-image-placeholder\\'><svg viewBox=\\'0 0 24 24\\' fill=\\'none\\' stroke=\\'currentColor\\' stroke-width=\\'1.5\\'><rect x=\\'3\\' y=\\'3\\' width=\\'18\\' height=\\'18\\' rx=\\'2\\'/><circle cx=\\'8.5\\' cy=\\'8.5\\' r=\\'1.5\\'/><path d=\\'M21 15l-5-5L5 21\\'/></svg></div>'">`;
        }
    }
}

function renderCards(newsList, isSavedView = false) {
    $grid.innerHTML = '';
    showEmpty(false);

    if (!newsList || newsList.length === 0) {
        showEmpty(true);
        $loadMoreContainer.style.display = 'none';
        return;
    }

    const toShow = newsList.slice(0, state.displayCount);

    toShow.forEach((news, i) => {
        const card = createCardElement(news, i, isSavedView);
        $grid.appendChild(card);
    });

    $loadMoreContainer.style.display = newsList.length > state.displayCount ? 'block' : 'none';
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ═══ Modal ═══
function openModal(news, isSavedView = false) {
    state.currentModalNews = news;

    const placeholderUrl = getPlaceholderUrl(news);
    const imgSrc = getImageUrl(news);
    const imageHtml = imgSrc
        ? `<div class="card-full-image-container">
        <img class="card-full-image" src="${imgSrc}" alt="${escapeHtml(news.title)}" onerror="this.onerror=null;this.src='${placeholderUrl}'">
      </div>`
        : `<div class="card-full-image-container">
        <img class="card-full-image" src="${placeholderUrl}" alt="${escapeHtml(news.title)}">
      </div>`;

    $cardNewsFull.innerHTML = `
    <div class="card-full-header">
      <h2 class="card-full-title">${escapeHtml(news.title)}</h2>
    </div>
    ${imageHtml}
    <div class="card-full-body">
      <p class="card-full-desc">${escapeHtml(news.description || '자세한 내용은 원문 링크를 통해 확인하세요.')}</p>
    </div>
    <div class="card-full-footer">
      <span class="card-full-source">@${escapeHtml(news.source)}</span>
      <span class="card-full-date">${formatDate(news.pubDate)}</span>
    </div>
  `;

    $modalSourceLink.href = news.link || '#';

    // Update save button state
    const alreadySaved = isNewsSaved(news);
    if (alreadySaved) {
        $modalSaveBtn.classList.add('saved');
        $modalSaveText.textContent = '저장됨 ✓';
    } else {
        $modalSaveBtn.classList.remove('saved');
        $modalSaveText.textContent = '저장하기';
    }

    // Show/hide delete button (only in saved view)
    if (isSavedView && news.id) {
        $modalDeleteBtn.style.display = 'flex';
        $modalDeleteBtn.onclick = async () => {
            await deleteSavedItem(news.id);
            closeModal();
        };
    } else {
        $modalDeleteBtn.style.display = 'none';
    }

    $modalOverlay.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeModal() {
    $modalOverlay.classList.remove('active');
    document.body.style.overflow = '';
    state.currentModalNews = null;
}

// ═══ Search & Filter ═══
async function performSearch(keyword) {
    if (!keyword || !keyword.trim()) return;

    const trimmedKeyword = keyword.trim();
    state.currentKeyword = trimmedKeyword;
    state.displayCount = 12;

    // If on saved tab, filter saved news locally
    if (state.currentCategory === 'saved') {
        const term = trimmedKeyword.toLowerCase();
        const filtered = state.savedNews.filter(item =>
            item.title.toLowerCase().includes(term) ||
            (item.description && item.description.toLowerCase().includes(term))
        );
        updateStatusBar(filtered.length, trimmedKeyword);
        renderCards(filtered, true);
        return;
    }

    showLoading(true);

    try {
        const data = await searchNews(trimmedKeyword, state.currentCategory);
        state.searchResults = data.results || [];
        showLoading(false);
        updateStatusBar(state.searchResults.length, trimmedKeyword);
        renderCards(state.searchResults);
    } catch (error) {
        console.error('Search error:', error);
        showLoading(false);
        showEmpty(true);
        updateStatusBar(0, trimmedKeyword);
    }
}

function filterByCategory(category) {
    state.currentCategory = category;
    state.displayCount = 12;
    state.currentKeyword = '';
    $searchInput.value = '';

    // Update active tab
    document.querySelectorAll('.tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.category === category);
    });

    if (category === 'saved') {
        displaySavedNews();
    } else {
        displayAllNews();
    }
}

function displaySavedNews() {
    updateStatusBar(state.savedNews.length, '');
    renderCards(state.savedNews, true);
}

function displayAllNews() {
    let newsList = [];
    const category = state.currentCategory;

    if (category === 'domestic') {
        newsList = state.allNews.domestic;
    } else if (category === 'world') {
        newsList = state.allNews.world;
    } else {
        // Interleave domestic and world news
        const d = [...state.allNews.domestic];
        const w = [...state.allNews.world];
        let di = 0, wi = 0;
        while (di < d.length || wi < w.length) {
            if (di < d.length) newsList.push(d[di++]);
            if (wi < w.length) newsList.push(w[wi++]);
        }
    }

    updateStatusBar(newsList.length, '');
    renderCards(newsList);
    state.searchResults = newsList;
}

// ═══ Event Listeners ═══
$searchBtn.addEventListener('click', () => {
    performSearch($searchInput.value);
});

$searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        performSearch($searchInput.value);
    }
});

// Category tabs
document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        filterByCategory(tab.dataset.category);
    });
});

// Keyword chips
document.querySelectorAll('.keyword-chip').forEach(chip => {
    chip.addEventListener('click', () => {
        const keyword = chip.dataset.keyword;
        $searchInput.value = keyword;

        // Switch to "all" tab if currently on saved
        if (state.currentCategory === 'saved') {
            state.currentCategory = 'all';
            document.querySelectorAll('.tab').forEach(t => {
                t.classList.toggle('active', t.dataset.category === 'all');
            });
        }

        performSearch(keyword);
    });
});

// Refresh
$refreshBtn.addEventListener('click', async () => {
    $refreshBtn.style.pointerEvents = 'none';
    showLoading(true);
    try {
        await refreshNews();
        const data = await fetchAllNews();
        state.allNews = { domestic: data.domestic || [], world: data.world || [] };
        if (state.currentKeyword) {
            performSearch(state.currentKeyword);
        } else {
            displayAllNews();
        }
    } catch (error) {
        console.error('Refresh error:', error);
    } finally {
        showLoading(false);
        $refreshBtn.style.pointerEvents = '';
    }
});

// Clear all saved
$clearSavedBtn.addEventListener('click', () => {
    if (confirm('저장된 뉴스를 모두 삭제하시겠습니까?')) {
        clearAllSaved();
    }
});

// Load more
$loadMoreBtn.addEventListener('click', () => {
    state.displayCount += 12;
    if (state.currentCategory === 'saved') {
        renderCards(state.savedNews, true);
    } else {
        renderCards(state.searchResults);
    }
});

// Modal: Save
$modalSaveBtn.addEventListener('click', async () => {
    if (!state.currentModalNews) return;
    if (isNewsSaved(state.currentModalNews)) return;

    const success = await saveNewsItem({
        title: state.currentModalNews.title,
        description: state.currentModalNews.description,
        link: state.currentModalNews.link,
        imageUrl: state.currentModalNews.imageUrl,
        pubDate: state.currentModalNews.pubDate,
        source: state.currentModalNews.source,
        category: state.currentModalNews.category
    });

    if (success) {
        $modalSaveBtn.classList.add('saved');
        $modalSaveText.textContent = '저장됨 ✓';
    }
});

// Modal: Close
$modalClose.addEventListener('click', closeModal);
$modalBackdrop.addEventListener('click', closeModal);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
});

// Network banner close
$networkBannerClose.addEventListener('click', () => {
    $networkBanner.style.display = 'none';
});

// ═══ Initialize ═══
async function init() {
    showLoading(true);

    try {
        // Fetch saved news and network info in parallel
        const [newsData] = await Promise.all([
            fetchAllNews(),
            fetchSavedNews(),
            loadNetworkInfo()
        ]);

        state.allNews = {
            domestic: newsData.domestic || [],
            world: newsData.world || []
        };

        showLoading(false);
        displayAllNews();
    } catch (error) {
        console.error('Init error:', error);
        showLoading(false);
        showEmpty(true);
        updateStatusBar(0, '');
    }
}

// Start the app
init();
