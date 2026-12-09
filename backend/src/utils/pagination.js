/**
 * @param {number} page
 * @param {number} pageSize
 * @returns {limit, offset}
 */
function getPagination(page = 1, pageSize = 10) {
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const limit = Math.min(500, Math.max(1, parseInt(pageSize, 10) || 10));
  const offset = (parsedPage - 1) * limit;
  return { limit, offset };
}

/**
 * @param {{ rows, count }} data
 * @param {number} page
 * @param {number} pageSize
 */
function getPagingData(data, page, pageSize) {
  const { count: total, rows: items } = data;
  const normalizedPage = Math.max(1, parseInt(page, 10) || 1);
  const normalizedPageSize = Math.min(500, Math.max(1, parseInt(pageSize, 10) || 10));
  return { items, total, page: normalizedPage, pageSize: normalizedPageSize };
}

module.exports = { getPagination, getPagingData };
