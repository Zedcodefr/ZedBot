type Level = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

const levels: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(scope: string, minLevel: Level = 'info'): Logger {
  const log = (level: Level) => {
    if (levels[level] < levels[minLevel]) return () => {};
    return (...args: unknown[]) => {
      const time = new Date().toISOString();
      console[level](`${time} ${level.toUpperCase().padEnd(5)} [${scope}]`, ...args);
    };
  };

  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}
