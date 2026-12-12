const { CATEGORIES } = require('./categories');

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isCalendarDate(value) {
  if (typeof value !== 'string' || !DATE_ONLY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validateExpenseInput(body) {
  const errors = [];
  const amount = body?.amount;
  const category = body?.category;
  const description = body?.description;
  const occurredAt = body?.occurredAt;
  const transcript = body?.transcript;

  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    errors.push('amount must be a positive number');
  }
  if (typeof category !== 'string' || !CATEGORIES.includes(category)) {
    errors.push(`category must be one of: ${CATEGORIES.join(', ')}`);
  }
  if (typeof description !== 'string' || !description.trim() || description.length > 500) {
    errors.push('description must be a non-empty string of at most 500 characters');
  }
  if (
    typeof occurredAt !== 'string'
    || !ISO_DATETIME_PATTERN.test(occurredAt)
    || !isCalendarDate(occurredAt.slice(0, 10))
    || Number.isNaN(Date.parse(occurredAt))
  ) {
    errors.push('occurredAt must be an ISO 8601 datetime with a timezone');
  }
  if (transcript !== undefined && transcript !== null && typeof transcript !== 'string') {
    errors.push('transcript must be a string or null');
  }

  if (errors.length) {
    return { errors };
  }

  return {
    value: {
      amount,
      category,
      description: description.trim(),
      occurredAt: new Date(occurredAt).toISOString(),
      transcript: transcript?.trim() || null,
    },
  };
}

module.exports = { isCalendarDate, validateExpenseInput };
