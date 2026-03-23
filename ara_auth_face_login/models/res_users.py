import json
from odoo import models, _
from odoo.exceptions import AccessDenied
from odoo.modules.registry import Registry
from odoo.addons.base.models.res_users import check_identity


class ResUsers(models.Model):
    _inherit = "res.users"

    @classmethod
    def _login(cls, db, credential, user_agent_env):
        if credential.get("type") == "face":
            credential["login"] = credential['login']

        return super()._login(db, credential, user_agent_env)


    def _check_credentials(self, credential, env):
        if credential['type'] == 'face':
            return {
                'uid': self.env.user.id,
                'auth_method': 'impersonation',
                'mfa': 'enforce',
            }
        else:
            return super()._check_credentials(credential, env)
