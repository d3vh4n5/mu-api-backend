import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadStaffNames,
  parseGameMasters,
  staffDisplayName,
} from './staff-names';

const FILE = `// -------------------------------
//                         [0~32]
// Account     Name        GMLevel
// -------------------------------
   "MackAdmin" "Kingpin"   32
   "HansAdmin" "Eva"       32
   "HansAdmin" "Otro"      8
end
`;

describe('staff-names', () => {
  it('lee cuenta y personaje de GameMaster.txt (primer personaje por cuenta)', () => {
    const names = parseGameMasters(FILE.replace(/\n/g, '\r\n'));
    expect([...names]).toEqual([
      ['mackadmin', 'Kingpin'],
      ['hansadmin', 'Eva'],
    ]);
  });

  it('muestra el personaje por cuenta o por nombre, sin importar mayúsculas', () => {
    const names = parseGameMasters(FILE);
    expect(staffDisplayName(names, 'hansadmin')).toBe('Eva');
    expect(staffDisplayName(names, 'Kingpin')).toBe('Kingpin');
    expect(staffDisplayName(names, 'EVA')).toBe('Eva');
    expect(staffDisplayName(names, 'admin')).toBeNull();
  });

  it('lee Util/GameMaster.txt de la carpeta Data; si falta, mapa vacío', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gm-'));
    try {
      expect((await loadStaffNames(dir)).size).toBe(0);
      await mkdir(join(dir, 'Util'));
      await writeFile(join(dir, 'Util', 'GameMaster.txt'), FILE, 'latin1');
      expect((await loadStaffNames(dir)).get('mackadmin')).toBe('Kingpin');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
