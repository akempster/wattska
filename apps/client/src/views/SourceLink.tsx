import { sourceUrl } from '../store/server.ts';

/** The licence, and where to get the source code: the AGPL has everyone using the app offered it. */
export function SourceLink() {
  return (
    <p class="hint">
      Free software under the GNU AGPL, without warranty.{' '}
      <a href={sourceUrl.value} target="_blank" rel="noopener noreferrer">
        Source code
      </a>
      {' · '}
      <a href="/third-party-licences.txt" target="_blank">
        Library licences
      </a>
    </p>
  );
}
