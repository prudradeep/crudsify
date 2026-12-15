"use strict";

const express = require("express");
const Endpoints = express.Router();
const _ = require("lodash");
const Boom = require("@hapi/boom");
const { Logger } = require("../helpers/logger");
const configStore = require("../config");
const { verifyToken } = require("../utils");
const {
  validationMiddleware,
  jsonFieldQuery,
  headerValidationMiddleware,
} = require("../middlewares/validate");
const { getScopeMiddleware } = require("../middlewares/scope");
const { swaggerHelper } = require("../helpers/swagger");
const {
  saveLogMiddleware,
  logApiMiddleware,
} = require("../middlewares/audit-log");

// Express 5 (path-to-regexp v8) uses brace groups for optional path segments.
// Convert the Express 4 form `/:param?` to `{/:param}` when registering routes.
const toExpress5Path = (path) =>
  path.replace(/\/:([A-Za-z0-9_]+)\?/g, "{/:$1}");

let authMiddleware = async (req, res, next) => {
  try {
    const decoded = await verifyToken(
      req.headers.authorization.replace("Bearer ", "")
    );
    if (!decoded.user) {
      throw Boom.unauthorized("Invalid token");
    }
    const { user, scope } = decoded;
    req.auth = {
      isValid: true,
      credentials: { user, scope },
    };
    next();
  } catch (err) {
    next(Boom.unauthorized("Invalid token"));
  }
};

const setAuthMiddleware = (middleware) => {
  authMiddleware = middleware;
};

/**
 *
 * @param {string} method: Method can be post, put, get, delete
 * @param {string} path: Api endpoint 
 * @param {boolean} auth: Enable authentication for the endpoint
 * @param {string} swaggerPath: Api endpoint for swagger UI
 * @param {string} summary: A summary for the endpoint
 * @param {string[]} tags: Endpoint tags for swagger UI
 * @param {body: Joi.object, params: Joi.object, query: Joi.object} validate: Joi validation object for the endpoint of body, query and parameters
 * @param {string[]} scope: A scope for the authorization.
 * @param {boolean} isJsonFields: Set true if model has json type field, Model is required.
 * @param {Sequelize model} model: A sequelize model
 * @param {(req, res, next)} authMiddleware: An optional authentication middleware for this endpoint.
 * @param {(req, res, next)[]} middlewares: A list of middlewares.
 * @param {(req, res, next)} handler: Handler method
 * @param {(req, res, next)[]} afterMiddlewares: A list of after middlewares.
 * @param {string} log: A loging message
 */
const generateEndpoint = ({
  method,
  path,
  auth,
  swaggerPath,
  summary,
  tags,
  validate,
  scope,
  isJsonFields,
  model,
  requestModel,
  authMiddleware: endpointAuthMiddleware,
  middlewares,
  handler,
  afterMiddlewares,
  log,
}) => {
  if (configStore.get("/logRoutes")) Logger.info(log);

  middlewares = middlewares ? middlewares : [];
  validate = validate ? validate : {};

  if (validate) {
    Object.keys(validate).forEach((val) => {
      if (val !== "form") {
        middlewares.unshift(validationMiddleware(validate[val], val));
      }
    });
  }

  if (isJsonFields) {
    if (model) middlewares.unshift(jsonFieldQuery(model));
    else Logger.error("Model is not defined");
  }

  if (auth) {
    if (scope) {
      if (!_.isArray(scope)) scope = [scope];
      if (!_.isEmpty(scope)) middlewares.unshift(getScopeMiddleware(scope));
    }
    middlewares = [
      headerValidationMiddleware,
      endpointAuthMiddleware || authMiddleware,
      ...middlewares,
    ];
  }

  if (requestModel) {
    middlewares.unshift((req, res, next) => {
      req.model = requestModel;
      next();
    });
  }

  afterMiddlewares = afterMiddlewares
    ? [...afterMiddlewares, saveLogMiddleware]
    : [logApiMiddleware(), saveLogMiddleware];

  method = method.toLowerCase();

  Endpoints[method](toExpress5Path(path), middlewares, handler, afterMiddlewares);

  if (configStore.get("/enableSwagger")) {
    path = swaggerPath ? swaggerPath : path;
    path = path.replace(/(:[a-zA-Z]+)/gm, `{$1}`).replace(/:/g, "");
    swaggerHelper({ method, path, summary, tags, validate, auth });
  }
};

module.exports = { generateEndpoint, Endpoints, setAuthMiddleware };
