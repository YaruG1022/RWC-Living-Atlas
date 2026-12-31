"""Offline gallery contract tests. No database or cloud storage is contacted."""
import asyncio
import contextlib
import importlib
import inspect
import io
import json
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


class GalleryContractTests(unittest.TestCase):
    saved = (101, 1, 'fixture', True, False, {'title': 'Gallery contract'}, {'start_year': 2001, 'team': 'River team'})

    @classmethod
    def setUpClass(cls):
        database = types.ModuleType('database')
        database.conn = MagicMock()
        database.cur = MagicMock()
        for name in ('get_connection', 'get_request_connection', 'release_request_connection'):
            setattr(database, name, MagicMock())
        azure = types.ModuleType('endpoint_files.azure_storage')
        azure.build_url = lambda name: 'https://example.invalid/' + name
        file_utils = types.ModuleType('endpoint_files.file_utils')
        file_utils.compress_file = MagicMock()
        cls.modules = patch.dict(sys.modules, {
            'database': database,
            'endpoint_files.azure_storage': azure,
            'endpoint_files.file_utils': file_utils,
        })
        cls.modules.start()
        cls.images = importlib.import_module('endpoint_files.images')
        cls.cards = importlib.import_module('endpoint_files.card')
        cls.db = database
        cls.cur = database.cur
        cls.conn = database.conn

    @classmethod
    def tearDownClass(cls):
        cls.modules.stop()
        sys.modules.pop('endpoint_files.images', None)
        sys.modules.pop('endpoint_files.card', None)

    def setUp(self):
        self.cur.reset_mock()
        self.conn.reset_mock()
        self.cur.fetchone.side_effect = None
        self.cur.fetchall.side_effect = None
        self.request_conn = MagicMock()
        self.request_cur = self.request_conn.cursor.return_value
        self.db.get_request_connection.reset_mock()
        self.db.get_request_connection.return_value = self.request_conn
        self.db.release_request_connection.reset_mock()
        self.request_cur.fetchall.return_value = [self.saved]
        actor = patch.object(self.cards, 'require_write_account', return_value=(1, 'fixture@example.invalid', False))
        actor.start()
        self.addCleanup(actor.stop)
        for name, row in [('require_write_account', (1,'fixture@example.invalid',False)),
                          ('require_project_editor', (1, True, 'fixture@example.invalid'))]:
            permission = patch.object(self.images, name, return_value=row)
            permission.start()
            self.addCleanup(permission.stop)
        self.store = (self.conn, self.cur)

    def form(self, **overrides):
        values = {
            name: parameter.default.default
            for name, parameter in inspect.signature(self.cards.upload_form).parameters.items()
            if name != 'session_token'
        }
        values.update(title='Gallery contract', username='fixture', email='fixture@example.invalid', name='Fixture', latitude='46', longitude='-117')
        values.update(session_token='a' * 43)
        values.update(overrides)
        with contextlib.redirect_stdout(io.StringIO()):
            return asyncio.run(self.cards.upload_form(**values))

    def test_protect_collaborator_edits_and_incompatible_visibility(self):
        for fields, status in [
            ({'original_details': '{"title":"Old"}'}, 409),
            ({'original_details': '[]'}, 422),
            ({'team_only': True, 'is_public': True}, 422),
            ({'draft_version': 1}, 422),
        ]:
            with self.subTest(fields=fields), self.assertRaises(self.cards.HTTPException) as error:
                self.form(update=True, **fields)
            self.assertEqual(error.exception.status_code, status)
        with patch.dict("os.environ", LOCAL_TEST_MODE="1"):
            self.form(update=True, original_details=json.dumps(self.saved[-2]), team_only=True)
        write = next(c.args for c in self.request_cur.execute.call_args_list if 'UPDATE Cards' in c.args[0])
        self.assertEqual((write[1][-6], write[1][-4]), (True, False))

    def test_create_and_update_all_layouts(self):
        layouts = ['multi', 'featured', 'slideshow'] + [f'grid-{i}' for i in range(1, 9)]
        for update in (False, True):
            for layout in layouts:
                with self.subTest(update=update, layout=layout):
                    cursor = self.request_cur
                    cursor.reset_mock()
                    cursor.fetchone.side_effect = None if update else [(1,), (101,)]
                    self.form(update=update, gallery_layout=layout)
                    statements = [call.args for call in cursor.execute.call_args_list
                                  if ('UPDATE Cards' in call.args[0] or 'INSERT INTO Cards' in call.args[0])]
                    sql, params = statements[0]
                    self.assertIn('GalleryLayout', sql)
                    self.assertEqual(sql.count('%s'), len(params))
                    self.assertEqual(params[-2] if update else params[-1], layout)

    def test_legacy_update_preserves_layout(self):
        self.form(update=True)
        sql, params = next(call.args for call in self.request_cur.execute.call_args_list if 'UPDATE Cards' in call.args[0])
        self.assertIn('GalleryLayout=COALESCE(%s, GalleryLayout)', sql)
        self.assertIsNone(params[-2])
        self.assertIsNone(params[10])  # Preserve an intentionally empty thumbnail.
        self.cur.execute.assert_not_called()
        self.request_conn.commit.assert_called_once()
        self.request_cur.close.assert_called_once()
        self.db.release_request_connection.assert_called_once_with(self.request_conn)

    def test_contact_email_is_metadata_and_does_not_replace_account_identity(self):
        self.request_cur.fetchone.side_effect = [(1,), (101,)]
        self.form(username='river-researcher', email='account@example.invalid', contact_email=' colleague@example.invalid ')
        lookup = next(call.args for call in self.request_cur.execute.call_args_list if 'SELECT userID FROM Users' in call.args[0])
        self.assertEqual(lookup[1], ('river-researcher', 'account@example.invalid'))
        sql, params = next(call.args for call in self.request_cur.execute.call_args_list if 'INSERT INTO Cards' in call.args[0])
        self.assertIn('ContactEmail', sql)
        self.assertEqual(params[0], 1)
        self.assertEqual(params[-2], 'colleague@example.invalid')

    def test_contact_changes_preserve_owner_and_legacy_updates_preserve_contact(self):
        for contact in (None, 'another@example.invalid'):
            with self.subTest(contact=contact):
                self.request_cur.reset_mock()
                self.form(update=True, contact_email=contact)
                sql, params = next(call.args for call in self.request_cur.execute.call_args_list if 'UPDATE Cards' in call.args[0])
                self.assertIn('ContactEmail=COALESCE(%s, ContactEmail)', sql)
                self.assertEqual(params[11], 1)
                self.assertEqual(params[-3], contact)

    def test_invalid_contact_email_is_rejected_before_database_access(self):
        for contact in ('not-an-email', 'a@b@c.invalid', 'a b@example.invalid', 'a' * 256 + '@example.invalid'):
            with self.subTest(contact=contact):
                with self.assertRaises(self.cards.HTTPException) as error:
                    self.form(contact_email=contact)
                self.assertEqual(error.exception.status_code, 422)
                self.db.get_request_connection.assert_not_called()
                self.cur.execute.assert_not_called()

    def test_research_updates_merge_against_locked_card_and_keep_date_posted(self):
        for payload, expected in (
            (None, self.saved[-1]),
            ('{"end_year": "2024", "team": ""}', {'start_year': 2001, 'end_year': 2024}),
        ):
            with self.subTest(payload=payload):
                self.request_cur.reset_mock()
                self.form(update=True, research=payload)
                lookup, write = self.request_cur.execute.call_args_list[:2]
                self.assertIn("FOR UPDATE OF c", lookup.args[0])
                sql, params = write.args
                self.assertIn("updated_at=statement_timestamp()", sql)
                self.assertNotIn("DatePosted", sql)
                self.assertEqual(json.loads(params[-5]), expected)

    def test_inconsistent_research_years_do_not_update_card(self):
        with self.assertRaises(self.cards.HTTPException) as error:
            self.form(update=True, research='{"end_year": 2000}')
        self.assertEqual(error.exception.status_code, 422)
        self.request_conn.rollback.assert_called_once()
        self.assertFalse(any('UPDATE Cards' in call.args[0] for call in self.request_cur.execute.call_args_list))

    def test_owner_edit_does_not_silently_overwrite_collaborator_research(self):
        for raw, code in (('{}', 409), ('invalid', 422), ('[]', 422)):
            with self.assertRaises(self.cards.HTTPException) as error:
                self.form(update=True, original_research=raw, research='{"team":"Revised"}')
            self.assertEqual(error.exception.status_code, code)
            self.assertFalse(any('UPDATE Cards' in call.args[0] for call in self.request_cur.execute.call_args_list))

        self.form(update=True, original_research=json.dumps(self.saved[-1]), research='{"team":"Revised"}')
        write = next(call.args for call in self.request_cur.execute.call_args_list if 'UPDATE Cards' in call.args[0])
        self.assertEqual(json.loads(write[1][-5]), {'start_year': 2001, 'team': 'Revised'})

    def test_missing_account_explains_recovery_without_writing_a_card(self):
        self.request_cur.fetchone.return_value = None
        with self.assertRaises(self.cards.HTTPException) as error:
            self.form()
        self.assertEqual(error.exception.status_code, 404)
        self.assertIn('sign in again', error.exception.detail)
        self.assertFalse(any('INSERT INTO Cards' in call.args[0] for call in self.request_cur.execute.call_args_list))

    def test_webp_thumbnail_matches_the_formats_offered_by_the_create_form(self):
        thumbnail = MagicMock(filename='cover.WEBP', content_type='image/webp')
        from PIL import Image
        data = io.BytesIO()
        Image.new('RGB', (16, 16), 'green').save(data, format='WEBP')
        thumbnail.file.read.return_value = data.getvalue()
        with patch.object(self.cards.azure_storage, 'upload_bytes', return_value='/cover.webp', create=True) as upload:
            self.assertEqual(self.cards.upload_image(thumbnail), '/cover.webp')
            self.assertEqual(upload.call_args.args[2], 'image/webp')
            self.assertEqual(Image.open(io.BytesIO(upload.call_args.args[1])).size, (16, 16))

    def test_framing_rejects_other_projects_images_and_preserves_draft_on_failure(self):
        self.request_cur.fetchall.side_effect = [[self.saved], [(1,)]]
        with self.assertRaises(self.cards.HTTPException) as error:
            self.form(update=True, image_presentations='{"999": {"fit":"cover", "x":20}}')
        self.assertEqual(error.exception.status_code, 422)
        self.request_conn.rollback.assert_called_once()

    def test_framing_is_saved_with_card_metadata(self):
        self.request_cur.fetchall.side_effect = [[self.saved], [(7,)]]
        self.form(update=True, image_presentations='{"7":{"fit":"contain"}}')
        statement = next(call.args for call in self.request_cur.execute.call_args_list if 'UPDATE CardImages SET Presentation' in call.args[0])
        self.assertEqual(statement[1][1:], (101, 7))
        self.assertIn('contain', statement[1][0])

    def test_retried_upload_token_returns_original_result_without_new_storage(self):
        self.cur.fetchone.side_effect = [(101,), (7, '/display.webp', '/original.png', 120, 80, {'fit':'cover'})]
        with patch.object(self.images, 'save_image_asset') as store:
            result = asyncio.run(self.images.upload_card_image(database=self.store, cardID=101, image=object(), altText='', presentation='{}', upload_token='same-upload'))
        self.assertEqual(result['imageID'], 7)
        store.assert_not_called()
        self.conn.rollback.assert_called_once()

    def test_new_cards_include_a_deletable_default_cover(self):
        self.request_cur.fetchone.side_effect = [(1,), (101,)]
        self.form(research='{"start_year": "2019"}')
        stmt = next(call.args for call in self.request_cur.execute.call_args_list if 'INSERT INTO Cards' in call.args[0])
        self.assertIn("nextval('project_card_id_seq')", stmt[0])
        self.assertIn("RETURNING CardID", stmt[0])
        self.assertEqual(json.loads(stmt[1][-4]), {'start_year': 2019})
        inserts = [call.args for call in self.request_cur.execute.call_args_list if 'INSERT INTO CardImages' in call.args[0]]
        self.assertEqual(len(inserts), 1)
        self.assertEqual(inserts[0][1], (101, self.cards.DEFAULT_THUMBNAIL_URL))

    def test_gallery_selection_validates_and_persists_without_deleting_images(self):
        for selection in ('[1, 3]', '[]'):
            with self.subTest(selection=selection):
                self.request_cur.reset_mock()
                self.request_cur.fetchone.return_value = ('point',)
                self.request_cur.fetchall.side_effect = [[self.saved], [(1,), (2,), (3,)]]
                self.form(update=True, gallery_image_ids=selection)
                sql, params = next(call.args for call in self.request_cur.execute.call_args_list if 'SET GalleryImageIDs' in call.args[0])
                self.assertEqual(params, (selection, 101))
                self.assertFalse(any('DELETE FROM CardImages' in call.args[0] for call in self.request_cur.execute.call_args_list))

    def test_invalid_selection_is_rejected_before_database_access(self):
        for selection in ('not-json', '{}', '[1,2,3,4,5,6,7]', '[1,1]', '[true]', '[0]', '["1"]'):
            with self.subTest(selection=selection):
                self.cur.reset_mock()
                with self.assertRaises(self.cards.HTTPException) as error:
                    self.form(update=True, gallery_image_ids=selection)
                self.assertEqual(error.exception.status_code, 422)
                self.db.get_request_connection.assert_not_called()

    def test_other_cards_images_cannot_be_selected(self):
        self.request_cur.fetchall.side_effect = [[self.saved], [(1,)]]
        with self.assertRaises(self.cards.HTTPException) as error:
            self.form(update=True, gallery_image_ids='[999]')
        self.assertEqual(error.exception.status_code, 422)
        self.request_conn.rollback.assert_called_once()

    def test_deleting_a_shared_default_cover_does_not_delete_its_asset(self):
        for url in ('/CEREO-logo.png', self.cards.DEFAULT_THUMBNAIL_URL):
            with self.subTest(url=url):
                self.cur.fetchone.side_effect = [(url, 101, None), ('point',)]
                self.cur.fetchall.return_value = []
                with patch.object(self.images.azure_storage, 'delete_from_url', create=True) as delete:
                    result = asyncio.run(self.images.delete_card_image(61, database=self.store))
                    self.assertTrue(result['success'])
                    delete.assert_not_called()

    def test_invalid_layout_and_thirty_one_images_fail_before_database_access(self):
        for values in ({'gallery_layout': 'grid-9'}, {'images': [object()] * 31}):
            with self.subTest(values=list(values)):
                with self.assertRaises(self.cards.HTTPException) as error:
                    self.form(**values)
                self.assertEqual(error.exception.status_code, 422)
                self.db.get_request_connection.assert_not_called()
                self.cur.execute.assert_not_called()

    def test_thirtieth_image_allowed_and_thirty_first_rejected_under_card_lock(self):
        for existing, incoming in ((8, 1), (29, 1), (8, 22)):
            self.cur.fetchone.side_effect = [(101,), (existing,)]
            self.images.reserve_image_slots(101, incoming)
            self.assertIn('FOR UPDATE', self.cur.execute.call_args_list[-2].args[0])
        self.cur.fetchone.side_effect = [(101,), (30,)]
        with self.assertRaises(self.images.HTTPException) as error:
            self.images.reserve_image_slots(101, 1)
        self.assertEqual(error.exception.status_code, 422)

    def test_single_and_batch_upload_reject_overflow_before_storage_and_release_lock(self):
        for batch in (False, True):
            self.conn.reset_mock()
            self.cur.fetchone.side_effect = [(101,), (30,)]
            with patch.object(self.images, 'save_image_asset') as upload:
                with self.assertRaises(self.images.HTTPException) as error:
                    asyncio.run(self.images.upload_card_images(database=self.store, cardID=101, images=[object()], altTexts=None) if batch
                                else self.images.upload_card_image(database=self.store, cardID=101, image=object(), altText='', presentation='{}', upload_token=None))
                self.assertEqual(error.exception.status_code, 422)
                upload.assert_not_called()
                self.conn.rollback.assert_called_once()

    def test_gallery_response_includes_saved_layout_and_missing_card_is_404(self):
        self.cur.fetchone.return_value = ('grid-8', [1])
        self.cur.fetchall.return_value = [(1, '/fixture.jpg', 0, 'Fixture', None)]
        result = asyncio.run(self.images.get_card_images(101, token=None, database=self.store))
        self.assertEqual(result['galleryLayout'], 'grid-8')
        self.assertEqual(result['galleryImageIDs'], [1])
        self.assertEqual(result['images'][0]['imageID'], 1)
        self.cur.fetchone.return_value = None
        with self.assertRaises(self.images.HTTPException) as error:
            asyncio.run(self.images.get_card_images(999, token=None, database=self.store))
        self.assertEqual(error.exception.status_code, 404)


if __name__ == '__main__':
    unittest.main()
