/**
 * Stand-in for geoip-lite, which reads its database from disk and can't run on Workers. Lookups return null, so the
 * upstream server's optional geographic enrichment of IPs is skipped; everything else works unchanged.
 */
export interface Lookup {
  range: [number, number];
  country: string;
  region: string;
  eu: '0' | '1';
  timezone: string;
  city: string;
  ll: [number, number];
  metro: number;
  area: number;
}
const geoip = {
  lookup(_ip: string): Lookup | null {
    return null;
  },
};
export default geoip;
