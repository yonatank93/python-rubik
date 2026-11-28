from setuptools import setup, find_packages
from os import path
from codecs import open

__author__ = "Victor Cabezas"

here = path.abspath(path.dirname(__file__))
# Get the long description from the README file
with open(path.join(here, "README.rst"), encoding="utf-8") as f:
    long_description = f.read()

install_reqs = []

setup(
    name="rubik_solver",
    author="Victor Cabezas",
    author_email="wiston666@gmail.com",
    version="0.3.0",
    description="Rubik solver algorithms and 3D interactive web interface",
    long_description=long_description,
    url="https://github.com/yonatank93/python-rubik",
    classifiers=[
        "Development Status :: 4 - Beta",
        "License :: OSI Approved :: MIT License",
        "Programming Language :: Python :: 3",
        "Programming Language :: Python :: 3.8",
        "Programming Language :: Python :: 3.9",
        "Programming Language :: Python :: 3.10",
        "Programming Language :: Python :: 3.11",
        "Programming Language :: Python :: 3.12",
    ],
    packages=find_packages(exclude=["contrib", "docs", "tests"]),
    install_requires=install_reqs,
    package_data={
        "rubik_solver": [
            "CoordCube/*.csv",
            "web/*.html",
            "web/*.css",
            "web/js/*.js",
        ]
    },
    entry_points={"console_scripts": ["rubik_solver=rubik_solver.main:main"]},
    include_package_data=True,
)
