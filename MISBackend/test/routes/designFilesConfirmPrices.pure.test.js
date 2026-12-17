// Confirm Final File → Create Order must run the same price-list check as
// billing and new orders, before an order number is taken.
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../src/routes/DesignFiles.js'), 'utf8');
const route = source.slice(source.indexOf("router.post('/confirm-final'"), source.indexOf("router.post('/update-print-job'"));

describe('design-files confirm-final price check', () => {
  it('re-prices the item lines with checkLinePrices', () => {
    expect(route).toMatch(/await checkLinePrices\(items\.map\(/);
    expect(route).toMatch(/admin: isPriceAdmin\(req\)/);
    expect(route).toMatch(/previous: intakeOrder\?\.Items \|\| \[\]/);
    expect(route).toMatch(/normalizePriceChoice\(it\?\.priceChoice\)/);
    expect(route).toMatch(/orderDoc\.Items = itemLines;/);
  });

  it('checks before an order number is allocated', () => {
    expect(route.indexOf('checkLinePrices(')).toBeGreaterThan(0);
    expect(route.indexOf('checkLinePrices(')).toBeLessThan(route.indexOf('nextOrderNumber()'));
  });

  it('returns the check error status (400/403) instead of 500', () => {
    expect(route).toMatch(/res\.status\(err\.statusCode \|\| 500\)/);
  });
});
