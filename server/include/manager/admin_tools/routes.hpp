#pragma once

#include <crow.h>

#include <manager/auth/authorization_middleware.hpp>
#include <manager/auth/middleware.hpp>

namespace ADMIN_TOOLS {
using App = crow::App<
    MIDDLEWARE::AuthMiddleware,
    MIDDLEWARE::AuthorizationMiddleware>;

void setup(App& app);
}
