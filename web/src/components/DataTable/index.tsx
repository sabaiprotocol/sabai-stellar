import type { CSSProperties, ReactNode } from 'react';
import styles from './DataTable.module.scss';

export interface TableRow {
  key: string;
  cells: ReactNode[];
}

interface Props {
  headers: string[];
  /** grid-template-columns shared by the header and every row. */
  template: string;
  rows: TableRow[];
}

/** Grid table: a header strip above zebra rows, collapsing to labelled
 *  cells below 1300px. */
export function DataTable({ headers, template, rows }: Props) {
  return (
    <div className={styles.table} style={{ '--cols': template } as CSSProperties}>
      <ul className={styles.headers}>
        {headers.map((h) => (
          <li key={h} className={styles.headerItem}>
            {h}
          </li>
        ))}
      </ul>
      <ul className={styles.rows}>
        {rows.map((row) => (
          <li key={row.key} className={styles.row}>
            <ul className={styles.cells}>
              {row.cells.map((cell, i) => (
                <li key={headers[i]} className={styles.cell}>
                  <h3 className={styles.cellTitle}>{headers[i]}</h3>
                  <div className={styles.cellValue}>{cell}</div>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
