"""Check real supplied clips against all rewritten playback references, without a build."""
import importlib.util
import json
from pathlib import Path
import re
import unittest

spec = importlib.util.spec_from_file_location('game_media', Path(__file__).with_name('game-media.py'))
media = importlib.util.module_from_spec(spec)
spec.loader.exec_module(media)


class ReleaseMediaTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = dict(media.source_audio(media.MEDIA))
        cls.packed = dict(media.packed_audio(media.MEDIA))

    def audio(self, path):
        self.assertRegex(path, r'^rongxia/media/[a-f0-9]{24}[.](mp3|ogg)$')
        return self.packed[path.removeprefix('rongxia/')]

    def test_every_language_and_duration_still_resolves_to_its_original_recording(self):
        source = json.loads(self.source['voice/index.json'])['packs']
        packed = json.loads(self.packed['voice/index.json'])['packs']
        self.assertEqual(len(packed), len(source))
        for before, after in zip(source, packed):
            self.assertEqual({k: v for k, v in before.items() if k != 'clips'},
                             {k: v for k, v in after.items() if k != 'clips'})
            self.assertEqual(before['clips'].keys(), after['clips'].keys())
            for cue, (name, duration) in before['clips'].items():
                path, actual_duration = after['clips'][cue]
                self.assertEqual(duration, actual_duration)
                self.assertEqual(self.audio(path), self.source['voice/' + before['id'] + '/' + name])

    def test_effects_and_music_keep_their_playback_meaning(self):
        effects = json.loads(self.packed['sfx/index.json'])
        self.assertEqual(set(effects), set(media.SFX))
        for cue, path in effects.items():
            self.assertEqual(self.audio(path), self.source['sfx/' + cue + '.mp3'])
        music = json.loads(self.packed['music/index.json'])
        original = json.loads(self.source['music/index.json'])
        self.assertEqual(music.keys(), original.keys())
        for scene, name in original.items():
            self.assertEqual(self.audio(music[scene]), self.source['music/' + name])

    def test_only_unique_content_and_runtime_indexes_are_shipped(self):
        original = [data for path, data in self.source.items() if path.endswith(('.mp3', '.ogg'))]
        clips = {path: data for path, data in self.packed.items() if path.startswith('media/')}
        self.assertLess(len(clips), len(original))
        self.assertEqual(set(clips.values()), set(original))
        self.assertEqual(len(clips), len(set(clips.values())))
        self.assertEqual(set(self.packed) - set(clips),
                         {'voice/index.json', 'sfx/index.json', 'music/index.json'})
        self.assertTrue(all(re.fullmatch(r'media/[a-f0-9]{24}[.](mp3|ogg)', path) for path in clips))


if __name__ == '__main__':
    unittest.main()
