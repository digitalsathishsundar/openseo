// Tiny argv helpers. Deliberately not a dependency: these four commands need
// flags, a couple of values and --help, nothing more.

export function parseArgs(argv = process.argv.slice(2)) {
  return {
    raw: argv,
    has: (flag) => argv.includes(flag),
    value: (flag, fallback = null) => {
      const i = argv.indexOf(flag);
      if (i < 0) return fallback;
      const next = argv[i + 1];
      return next === undefined || next.startsWith("--") ? fallback : next;
    },
    number: (flag, fallback = null) => {
      const i = argv.indexOf(flag);
      if (i < 0) return fallback;
      const n = Number(argv[i + 1]);
      return Number.isFinite(n) ? n : fallback;
    },
    /**
     * Bare arguments, with the values of value-taking flags excluded — pass
     * those flags' names, or `--keyphrase foo` leaves "foo" looking like a
     * positional URL.
     */
    positional: (valueFlags = []) => {
      const out = [];
      for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith("--")) {
          if (valueFlags.includes(a) && argv[i + 1] && !argv[i + 1].startsWith("--")) i++;
          continue;
        }
        if (a.startsWith("-") && a.length > 1 && !/^-\d/.test(a)) continue;
        out.push(a);
      }
      return out;
    },
  };
}

/** Print help and exit 0. Every command calls this before touching config. */
export function helpAndExit(text) {
  console.log(text.trim());
  process.exit(0);
}

export function fail(message) {
  console.error(message);
  process.exit(1);
}
