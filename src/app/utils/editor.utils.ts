export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
}

export function getFileBasename(filePath: string, fallback = 'Untitled'): string {
  if (!filePath) return fallback;
  return filePath.split('\\').pop()?.split('/').pop() || fallback;
}

export function scrollElementIntoView(selector: string, smooth = true, delayMs = 10): void {
  setTimeout(() => {
    const element = document.querySelector(selector);
    if (element) {
      element.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'nearest' });
    }
  }, delayMs);
}

export function stripHtmlToPlainText(content: string): string {
  if (!content) return '';
  if (content.includes('<div>') || content.includes('<p>') || content.includes('<br>') || content.includes('<')) {
    const doc = new DOMParser().parseFromString(content, 'text/html');
    return (doc.body.textContent || '').replace(/\r\n/g, '\n');
  }
  return content;
}

export function extractFirstLineTitle(raw: string): string {
  if (!raw) return 'Untitled';
  const text = raw.includes('<') ? stripHtmlToPlainText(raw) : raw;
  const firstLine = text.replace(/\r\n/g, '\n').trim().split('\n')[0]?.trim();
  return firstLine || 'Untitled';
}

export function formatSqliteDate(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr.replace(' ', 'T') + 'Z');
    return date.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return dateStr;
  }
}

export function formatTimeAgo(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr.replace(' ', 'T') + 'Z');
    const diffMs = Date.now() - date.getTime();
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHr = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHr / 24);

    if (diffSec < 10) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;
    if (diffDay < 7) return `${diffDay}d ago`;
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  } catch {
    return dateStr;
  }
}

export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.split('\n');
  const newLines = newText.replace(/\n$/, '').split('\n');

  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) {
    start++;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const prefix: DiffLine[] = oldLines.slice(0, start).map((text) => ({ type: 'same', text }));
  const suffix: DiffLine[] = oldLines.slice(oldEnd + 1).map((text) => ({ type: 'same', text }));
  const midOld = oldLines.slice(start, oldEnd + 1);
  const midNew = newLines.slice(start, newEnd + 1);

  const m = midOld.length;
  const n = midNew.length;
  let midResult: DiffLine[] = [];

  if (m * n > 250000 || m > 1000 || n > 1000) {
    midResult = [
      ...midOld.map((text): DiffLine => ({ type: 'removed', text })),
      ...midNew.map((text): DiffLine => ({ type: 'added', text })),
    ];
  } else if (m === 0) {
    midResult = midNew.map((text): DiffLine => ({ type: 'added', text }));
  } else if (n === 0) {
    midResult = midOld.map((text): DiffLine => ({ type: 'removed', text }));
  } else {
    const dp = new Int32Array((m + 1) * (n + 1));
    const getDp = (r: number, c: number) => dp[r * (n + 1) + c];
    const setDp = (r: number, c: number, v: number) => {
      dp[r * (n + 1) + c] = v;
    };

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (midOld[i - 1] === midNew[j - 1]) {
          setDp(i, j, getDp(i - 1, j - 1) + 1);
        } else {
          const top = getDp(i - 1, j);
          const left = getDp(i, j - 1);
          setDp(i, j, top > left ? top : left);
        }
      }
    }

    let i = m;
    let j = n;
    const stack: DiffLine[] = [];
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && midOld[i - 1] === midNew[j - 1]) {
        stack.push({ type: 'same', text: midOld[i - 1] });
        i--;
        j--;
      } else if (j > 0 && (i === 0 || getDp(i, j - 1) >= getDp(i - 1, j))) {
        stack.push({ type: 'added', text: midNew[j - 1] });
        j--;
      } else {
        stack.push({ type: 'removed', text: midOld[i - 1] });
        i--;
      }
    }
    stack.reverse();
    midResult = stack;
  }

  return [...prefix, ...midResult, ...suffix];
}
