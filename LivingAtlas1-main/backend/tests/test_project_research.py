"""Research input checks without database or cloud connections."""

import json
import unittest

from fastapi import HTTPException

from project_research import merge_research


class ResearchTests(unittest.TestCase):
    def test_optional_fields_are_normalized_and_empty_values_removed(self):
        fields = {
            'start_year': ' 2019 ', 'end_year': 2024, 'status': 'Completed',
            'principal_investigator': 'Rivera', 'team': 'Water lab', 'questions': 'Why?',
            'methodology': ' Survey ', 'variables': '温度', 'sampling_frequency': 'Monthly',
            'data_availability': 'On request', 'publications': 'Paper A\nPaper B',
            'data_license': 'CC BY 4.0', 'study_area': 'Yakima', 'datasets': 'Survey data',
            'doi': 'https://doi.org/10.1234/data-1',
        }
        normalized = merge_research(json.dumps(fields))
        self.assertEqual(normalized, {**fields, "start_year": 2019, "methodology": "Survey"})
        self.assertEqual(merge_research(None, normalized), normalized)
        self.assertEqual(merge_research('{}', normalized), normalized)
        self.assertEqual(merge_research(json.dumps(dict.fromkeys(fields, '  ')), normalized), {})
        self.assertEqual(merge_research('{"end_year":null}', {'end_year': 2024}), {})
        self.assertEqual(merge_research('{"doi":"10.1234/Z"}'), {'doi': '10.1234/Z'})

    def test_invalid_input_is_rejected(self):
        for payload in (
            'invalid', '[]', 'null', '{"unknown": "value"}',
            '{"start_year": 2020, "end_year": 2019}', '{"end_year": true}',
            '{"start_year": 1}', '{"start_year": "20XX"}', '{"end_year": 2026.0}',
            '{"status": "Done"}', '{"data_availability": "Maybe"}',
            '{"questions": []}', '{"team": {"author": "Ada"}}',
            '{"doi": "https://other.example/10.1234/item"}', '{"doi": "10.1234/a b"}',
            json.dumps({'variables': 'v' * 4001}), json.dumps({'team': 'bad\0value'}),
            json.dumps({'variables': '\ud800'}),
        ):
            with self.subTest(payload=payload[:40]), self.assertRaises(HTTPException) as error:
                merge_research(payload)
            self.assertEqual(error.exception.status_code, 422)
