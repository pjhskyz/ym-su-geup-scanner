/* 리포트 브리핑 화면의 계산 부분(화면 없이 테스트할 수 있게 따로 둔다): 거르기, 건수, 표시 형식. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReportsLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPES = {company: '기업', industry: '산업'};
  // 목표주가 방향(FnGuide 기준). 색은 국내 관례대로 상향 빨강, 하향 파랑.
  const CHANGES = {up: {text: '상향', mark: '▲', tone: 'up'}, down: {text: '하향', mark: '▼', tone: 'down'}, keep: {text: '유지', mark: '', tone: 'flat'}, new: {text: '신규', mark: '', tone: 'new'}};
  const isNumber = value => typeof value === 'number' && Number.isFinite(value);

  // 구분(전체·기업·산업), 목표주가 방향, 검색어로 거른다. 검색은 종목·업종·증권사·작성자·제목·코드에서 찾는다.
  function filter(items, options = {}) {
    const type = options.type || 'all', change = options.change || 'all', query = String(options.query || '').trim().toLowerCase();
    return (items || []).filter(item => {
      if (type !== 'all' && item.type !== type) return false;
      if (change !== 'all' && item.change !== change) return false;
      if (options.detailedOnly && item.status !== 'summarized') return false;
      if (!query) return true;
      return [item.name, item.sector, item.broker, item.author, item.title, item.code].some(text => String(text || '').toLowerCase().includes(query));
    });
  }

  function counts(items) {
    const list = items || [];
    return {all: list.length, company: list.filter(i => i.type === 'company').length, industry: list.filter(i => i.type === 'industry').length,
      detailed: list.filter(i => i.status === 'summarized').length, unread: list.filter(i => i.status === 'unread').length,
      up: list.filter(i => i.change === 'up').length, down: list.filter(i => i.change === 'down').length,
      keep: list.filter(i => i.change === 'keep').length, new: list.filter(i => i.change === 'new').length};
  }

  const won = value => isNumber(value) ? Math.round(value).toLocaleString('ko-KR') + '원' : '—';
  const signed = (value, digits = 1) => isNumber(value) ? (value > 0 ? '+' : '') + value.toFixed(digits) + '%' : '—';
  const direction = value => !isNumber(value) || value === 0 ? 'flat' : value > 0 ? 'up' : 'down';
  const label = item => `${TYPES[item.type] || ''} ${item.no || ''}번`.trim();
  const change = item => CHANGES[item && item.change] || null;
  // 그날 두 번째 수집부터 더해진 리포트인가(첫 수집 시각과 다르면 나중에 더해진 것).
  const addedLater = (item, brief) => { const first = ((brief && brief.editions) || [])[0]; return !!(first && item.added && item.added !== first.asof); };
  const linkLabel = url => /^https:\/\/www\.fnguide\.com\//.test(url || '') ? 'FnGuide 원문(로그인 필요)' : '네이버 증권에서 보기';
  const httpLink = url => typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : '';

  // 목록에서 가장 최근 날짜가 위로 오게 한다.
  function sortIndex(items) {
    return (items || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  return {TYPES, CHANGES, isNumber, filter, counts, won, signed, direction, label, change, addedLater, linkLabel, httpLink, sortIndex};
});
