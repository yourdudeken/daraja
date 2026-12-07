"""Root export smoke test for the documented Python surface (FR-41 / AC-50).

The reference docs promise that Age on Network, B2CHakikisha, Mobile Center, and
Mobile Number Validation models and services are importable from the top-level
``daraja`` package. This test fails if any documented name drifts out of the
root surface.
"""

import importlib

import pytest

ROOT_MODEL_EXPORTS = [
    # Age on Network
    "AgeOnNetworkRequest",
    "AgeOnNetworkResponse",
    # B2CHakikisha
    "B2CHakikishaRequestHeader",
    "B2CHakikishaRequestBody",
    "B2CHakikishaRequest",
    "B2CHakikishaResponseHeader",
    "B2CHakikishaCustomerName",
    "B2CHakikishaResponse",
    # Mobile Center
    "MobileCenterChildOffer",
    "MobileCenterCharacteristicValue",
    "MobileCenterRelatedSubscription",
    "MobileCenterLineItem",
    "MobileCenterFetchOffersRequest",
    "MobileCenterFetchOffersResponse",
    "MobileCenterPurchaseHeader",
    "MobileCenterPurchaseRequest",
    "MobileCenterPurchaseResponse",
    "MobileCenterStatusRequest",
    "MobileCenterStatusResponse",
    # Mobile Number Validation
    "MobileNumberValidationRequest",
    "MobileNumberValidationResponse",
    # IMSI V2 (distinct hashed-only operation)
    "IMSIV2Request",
    "IMSIV2Response",
]

ROOT_SERVICE_EXPORTS = [
    "AgeOnNetworkService",
    "B2CHakikishaService",
    "MobileCenterService",
    "MobileNumberValidationService",
    "IMSIService",
    "IMSIV2Service",
]


@pytest.mark.parametrize("name", ROOT_MODEL_EXPORTS + ROOT_SERVICE_EXPORTS)
def test_documented_name_is_exported_from_root(name):
    daraja = importlib.import_module("daraja")
    assert hasattr(daraja, name), f"{name} is not exported from daraja"
    assert name in daraja.__all__, f"{name} missing from daraja.__all__"


@pytest.mark.parametrize("name", ROOT_SERVICE_EXPORTS)
def test_root_service_matches_services_package(name):
    daraja = importlib.import_module("daraja")
    services = importlib.import_module("daraja.services")
    assert getattr(daraja, name) is getattr(services, name)


@pytest.mark.parametrize("name", ROOT_MODEL_EXPORTS)
def test_root_model_matches_models_package(name):
    daraja = importlib.import_module("daraja")
    models = importlib.import_module("daraja.models")
    assert getattr(daraja, name) is getattr(models, name)
