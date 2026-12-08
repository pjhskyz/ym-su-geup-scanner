/* 리포트 브리핑 화면의 계산 부분(화면 없이 테스트할 수 있게 따로 둔다): 거르기, 건수, 표시 형식. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReportsLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPES = {company: '기업', industry: '산업'};
  const isNumber = value => typeof value === 'number' && Number.isFinite(value);

  // 구분(전체·기업·산업)과 검색어로 거른다. 검색은 종목·업종·증권사·제목·코드에서 찾는다.
  function filter(items, options = {}) {
    const type = options.type || 'all', query = String(options.query || '').trim().toLowerCase();
    return (items || []).filter(item => {
      if (type !== 'all' && item.type !== type) return false;
      if (options.detailedOnly && item.status !== 'summarized') return false;
      if (!query) return true;
      return [item.name, item.sector, item.broker, item.title, item.code].some(text => String(text || '').toLowerCase().includes(query));
    });
  }

  function counts(items) {
    const list = items || [];
    return {all: list.length, company: list.filter(i => i.type === 'company').length, industry: list.filter(i => i.type === 'industry').length,
      detailed: list.filter(i => i.status === 'summarized').length, unread: list.filter(i => i.status === 'unread').length};
  }

  const won = value => isNumber(value) ? Math.round(value).toLocaleString('ko-KR') + '원' : '—';
  const signed = (value, digits = 1) => isNumber(value) ? (value > 0 ? '+' : '') + value.toFixed(digits) + '%' : '—';
  const direction = value => !isNumber(value) || value === 0 ? 'flat' : value > 0 ? 'up' : 'down';
  const label = item => `${TYPES[item.type] || ''} ${item.no || ''}번`.trim();
  const httpLink = url => typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : '';

  // 목록에서 가장 최근 날짜가 위로 오게 한다.
  function sortIndex(items) {
    return (items || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  return {TYPES, isNumber, filter, counts, won, signed, direction, label, httpLink, sortIndex};
});
