class SafeJSON {

  static stringify(data: unknown, fallback = '{}') {
    try {
      if (Array.isArray(data) || (typeof data === 'object' && data !== null)) {
        return JSON.stringify(data);
      }
    return fallback;
    } catch(err) {
    return fallback; 
  }
  }

  static parse(data: unknown, fallback = '{}') {
    try {
      if (typeof data === 'string') {
        return JSON.parse(data);
      }
      return fallback;
    } catch(err) {
     return fallback || {};
    }
  }
}
export { SafeJSON };
