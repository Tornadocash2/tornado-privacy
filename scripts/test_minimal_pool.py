"""Local variant checks. Run after `scarb build -p privacy` (no node required)."""
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
ARTIFACT = ROOT / 'target/dev/privacy_Privacy.contract_class.json'


class MinimalPool(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.abi = json.loads(ARTIFACT.read_bytes())['abi']
        cls.methods = {f['name']: f for e in cls.abi if e['type'] == 'interface'
                       for f in e['items']}

    def test_constructor_and_apply_inputs(self):
        ctor = next(e for e in self.abi if e['type'] == 'constructor')
        self.assertEqual([i['name'] for i in ctor['inputs']],
                         ['governance_admin', 'proof_validity_blocks'])
        self.assertEqual(self.methods['apply_actions']['inputs'], [
            {'name': 'actions', 'type': 'core::array::Span::<privacy::actions::ServerAction>'}])

    def test_no_policy_or_key_configuration(self):
        self.assertFalse({f'{verb}_{name}' for verb in ('set', 'get') for name in
                          ('auditor_public_key', 'screener_public_key', 'open_note_screening_policy')}
                         & self.methods.keys())
        self.assertFalse(any('ScreeningAttestation' in e['name'] or
                             'OpenNoteScreeningPolicy' in e['name'] for e in self.abi))

    def test_registration_only_writes_public_key(self):
        source = (ROOT / 'packages/privacy/src/privacy.cairo').read_text()
        register = source.split('fn set_viewing_key(', 1)[1].split('\n        }', 1)[0]
        self.assertEqual(register.count('to_write_once_action('), 1)
        self.assertIn('self.public_key.entry(user_addr)', register)
        self.assertIn('value: user_public_key', register)
        self.assertNotIn('self.enc_private_key', source)
        self.assertNotIn('encrypt_private_key(', source)
        self.assertNotIn('encrypt_user_addr(', source)


if __name__ == '__main__':
    unittest.main()
