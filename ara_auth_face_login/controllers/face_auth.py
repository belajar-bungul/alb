from odoo import http
from odoo.http import request
import uuid
import base64

class FaceEmployeeAuth(http.Controller):

    @http.route(
        "/auth/face/employee_challenge",
        type="json",
        auth="public",
        csrf=False
    )
    def employee_face_challenge(self, **kwargs):
        employees = request.env['hr.employee'].sudo().search([
            ('image_1920', '!=', False),
            ('user_id', '!=', False)
        ])

        if not employees:
            return {"error": "No employee found"}

        result = []

        for emp in employees:
            token = str(uuid.uuid4())
            if 'face_login' not in request.session:
                request.session['face_login'] = {}
            request.session['face_login'][str(emp.id)] = token

            image_base64 = emp.image_1920

            result.append({
                "employee_id": emp.id,
                "login": emp.user_id.login,
                "password": emp.user_id.password,
                "token": token,
                "image": image_base64,
            })

        return result
